const test = require("node:test")
const assert = require("node:assert/strict")
const { spawn } = require("node:child_process")
const { once } = require("node:events")
const fs = require("node:fs")
const os = require("node:os")
const path = require("node:path")
const { pathToFileURL } = require("node:url")
const { gzipSync } = require("node:zlib")

const helper = path.resolve(__dirname, "../image-preview.py")
const svg = content => `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 100 50">${content}</svg>`
const red = svg('<rect width="100" height="50" fill="red"/>')

function directory(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "open-file-image-"))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  return dir
}

// Keep stdin open like Quickshell until Qt would have read the snapshot.
async function preview(dir, name, data, inspect) {
  const file = path.join(dir, name)
  fs.writeFileSync(file, data)
  const child = spawn("/usr/bin/python3", ["-I", "-S", helper], { cwd: dir, timeout: 5000 })
  const exited = once(child, "close")
  child.stdin.write(JSON.stringify(file) + "\n")
  let descriptor = ""
  try {
    for await (const chunk of child.stdout) {
      descriptor += chunk
      if (!descriptor.endsWith("\n")) continue
      assert.match(descriptor, /^\d+\n$/)
      const snapshot = `/proc/${child.pid}/fd/${descriptor.trim()}`
      if (inspect) inspect(snapshot, file)
      const bytes = fs.readFileSync(snapshot)
      child.stdin.end()
      assert.deepEqual(await exited, [0, null])
      return bytes
    }
    assert.equal(descriptor, "")
    assert.deepEqual(await exited, [1, null])
    return null
  } finally {
    child.stdin.end()
  }
}

test("SVG renders to a sealed, proportional PNG with bounded dimensions", async t => {
  const png = await preview(directory(t), "logo #\n' 日本語.SVG", red, (snapshot) => {
    assert.throws(() => fs.truncateSync(snapshot, 0), { code: "EPERM" })
  })
  assert.equal(png.subarray(0, 8).toString("hex"), "89504e470d0a1a0a")
  assert.equal(png.readUInt32BE(16), 640)
  assert.equal(png.readUInt32BE(20), 320)
  assert.ok(png.length <= 2 * 1024 * 1024)
})

test("SVG cannot load images relative to the file, the working directory or a file URI", async t => {
  const dir = directory(t)
  const png = await preview(dir, "red.svg", red)
  const blank = await preview(dir, "blank.svg", svg(""))
  assert.notDeepEqual(png, blank)
  const file = path.join(dir, "red.png")
  fs.writeFileSync(file, png)
  for (const href of ["red.png", pathToFileURL(file).href]) {
    const linked = svg(`<image width="100" height="50" xlink:href="${href}"/>`)
    assert.deepEqual(await preview(dir, "linked.svg", linked), blank)
  }
})

test("rejects malformed, oversized, compressed and disguised SVG without publishing a descriptor", async t => {
  const dir = directory(t)
  for (const [name, data] of [
    ["invalid.svg", "<svg"],
    ["large.svg", red + " ".repeat(2 * 1024 * 1024)],
    ["compressed.svg", gzipSync(red)],
    ["renamed.png", red],
    ["renamed.gif", gzipSync(red)],
    ["fake.webp", "RIFF0000WEBP" + red]
  ]) {
    assert.equal(await preview(dir, name, data), null, name)
  }
})

test("changing a raster file after the check cannot redirect Qt to SVG", async t => {
  const dir = directory(t)
  const png = await preview(dir, "red.svg", red)
  const result = await preview(dir, "picture.png", png, (_, file) => fs.writeFileSync(file, red))
  assert.deepEqual(result, png)
})
