const test = require("node:test")
const assert = require("node:assert/strict")
const fs = require("node:fs")
const path = require("node:path")
const vm = require("node:vm")

const qml = fs.readFileSync(path.join(__dirname, "..", "Fzf.qml"), "utf8")

test("starts a direct search without waiting for state storage or an index", () => {
  const calls = []
  const context = {
    root: {
      activeIndex: 0, dirs: [{ path: "/home/test" }], searchGen: 12,
      stateDirReady: false, maxResults: 200, maxSearchOutputBytes: 262144
    },
    fieldsRepeater: { itemAt() { return { text: "folder/a" } } },
    SearchCommand: {
      searchCommand(...args) { calls.push(args); return { command: ["search"], input: "typed" } }
    },
    searchProc: { exec(command) { this.command = command } },
    searchWatchdog: { restart() { this.running = true } }
  }
  vm.createContext(context)
  const body = qml.match(/  function runSearch\(\) \{([\s\S]*?)\n  \}\n/)[1]
  vm.runInContext(`function runSearch() {${body}\n}; runSearch()`, context)

  assert.deepEqual(calls, [["folder/a", "/home/test", 200, 262144]])
  assert.deepEqual(context.searchProc.command, ["search"])
  assert.equal(context.searchProc.pendingInput, "typed")
  assert.equal(context.searchProc.pendingGen, 12)
  assert.equal(context.searchWatchdog.running, true)
  assert.doesNotMatch(qml, /indexProc|ensureIndex|indexReady/)
})

function qmlContext(context, functions) {
  vm.createContext(context)
  for (const name of functions) {
    const body = qml.match(new RegExp(`  function (${name}\\([^)]*\\)) \\{([\\s\\S]*?)\\n  \\}\\n`))
    vm.runInContext(`function ${body[1]} {${body[2]}\n}; root.${name} = ${name}`, context)
  }
  return context
}

test("ignores an old exit and preserves usable partial results", () => {
  const ctx = qmlContext({
    root: { searchGen: 12, searching: true, searchLimited: false, applyResults(gen, output) {
      this.results = { gen, output }
    } },
    searchWatchdog: { running: true, stop() { this.running = false } },
    SearchCommand: require("../SearchCommand.js")
  }, ["finishSearch"])

  // A newer request has already been queued; the old exit must not stop
  // its watchdog or make old results actionable again.
  assert.match(qml, /id: searchProc[\s\S]*?onStarted: \{[\s\S]*?startedGen = pendingGen/)
  assert.match(qml, /root\.finishSearch\(searchProc\.startedGen,/)
  ctx.root.finishSearch(11, 0, 0, "stale\0", "")
  assert.equal(ctx.searchWatchdog.running, true)
  assert.equal(ctx.root.results, undefined)

  ctx.root.finishSearch(12, 75, 0, "partial\0", "")
  assert.equal(ctx.searchWatchdog.running, false)
  assert.equal(ctx.root.searchLimited, true)
  assert.deepEqual(ctx.root.results, { gen: 12, output: "partial\0" })
})

test("reports a timeout instead of publishing output from a terminated search", () => {
  const ctx = qmlContext({
    root: { searchGen: 1, searching: true },
    searchWatchdog: { stop() {} },
    resultModel: { clear() { this.cleared = true } },
    strings: { t(key) { return key } },
    SearchCommand: require("../SearchCommand.js")
  }, ["finishSearch"])

  for (const [code, status] of [[124, 0], [137, 0], [9, 1]]) {
    ctx.root.searching = true
    ctx.resultModel.cleared = false
    ctx.root.finishSearch(1, code, status, "discard\0", "")
    assert.equal(ctx.root.searching, false)
    assert.equal(ctx.root.searchError, "search.timeout")
    assert.equal(ctx.resultModel.cleared, true)
  }
})

test("settles a failed start and cancels pending input even without an exit signal", () => {
  const ctx = qmlContext({
    root: { searchGen: 12, searching: true },
    searchProc: { startedGen: 11, pendingInput: "private query", running: true },
    searchWatchdog: { running: true, stop() { this.running = false } },
    strings: { t(key) { return key } }
  }, ["cancelSearch", "abandonSearch"])

  assert.match(qml, /id: searchWatchdog[\s\S]*?onTriggered: root\.abandonSearch\(\)/)
  ctx.root.abandonSearch()
  assert.equal(ctx.root.searchGen, 13)
  assert.equal(ctx.root.searching, false)
  assert.equal(ctx.root.searchError, "search.startFailed")
  assert.equal(ctx.searchProc.running, false)
  assert.equal(ctx.searchProc.pendingInput, "")
  assert.equal(ctx.searchWatchdog.running, false)
})
