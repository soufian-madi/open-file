# open-file

A Quickshell overlay for [Omarchy](https://omarchy.org/) that fuzzy-finds
files and folders anywhere in your home directory and opens them.

## What it does

Type into a single **Home** field and files and folders from anywhere in your
home directory appear, ranked by fzf. Hidden entries are included; noisy
directories (`.git`, `.cache`, `node_modules`, Steam data, the Trash, …) are
excluded. `Enter` opens the selection with its default application.

`Tab` completes the best fuzzy-matching subfolder (`docu` finds `Documents/`)
and narrows the search to it. Reopening the overlay returns you to the folder
you last searched.

When the screen is wide enough, a preview pane next to the results shows the
selected image, or the first lines of a text file the way Omarchy's `ff`
shows them. Folders and other files show their name and type. On narrower
screens the overlay keeps its single-column layout.

## Install

```bash
omarchy plugin add https://github.com/soufian-madi/open-file.git --enable
```

Also listed in the [Omarchy plugin marketplace](https://omarchyplugins.com/plugin.html?id=soufian.open-file).

## Remove

```bash
omarchy plugin remove soufian.open-file --yes
rm -f -- "${XDG_STATE_HOME:-$HOME/.local/state}/soufian.open-file/state.json"
rmdir -- "${XDG_STATE_HOME:-$HOME/.local/state}/soufian.open-file" 2>/dev/null || true
```

## Usage

The plugin registers a **folder icon** in the bar — the right section by
default, since `barWidget.defaultSection` is `right`. Click it to summon the
overlay and again to close it. Move it with:

```bash
omarchy bar move soufian.open-file --section left
```

The overlay can also be summoned through the shell:

```bash
omarchy-shell shell toggle soufian.open-file
```

To bind it to a key, add a line like this to `~/.config/hypr/bindings.lua`:

```lua
o.bind("SUPER + ALT + X", "File search", "omarchy-shell shell toggle soufian.open-file")
```

## Controls

- Type: fuzzy-search files and folders across your home directory
- `Super+C` / `Super+V`: copy selected search text / paste into the search field using Omarchy's universal shortcuts
- `Tab`: complete the current folder path
- `Ctrl+Tab`: toggle Edit / View mode (also clickable in the mode indicator)
- `Up` / `Down` or `Ctrl+K` / `Ctrl+J`: move the result selection
- `PageUp` / `PageDown` or `Ctrl+U` / `Ctrl+D`: move by ten results
- `Enter`: open the selected entry with its default application
- `Escape`: clear the current search, or close the overlay when empty
- Click a result to open it; click outside the card to close the overlay

## Opening files

**Edit mode** is the default and preserves the original opening behavior.
Files open through their MIME association (`xdg-mime query filetype` /
`query default`). Handlers mapped to `nvim.desktop` or `neovim.desktop` launch
`foot nvim -- <path>`, since `xdg-open` does not reliably start `Terminal=true`
handlers in this session. Unassociated text/code files also open in Neovim.
Everything else opens with `xdg-open`.

**View mode** opens files with `gio open`, which uses the desktop's file-type
database and default application associations. This recognizes Markdown by its
extension, instead of `xdg-mime`'s generic `file` fallback treating it as plain text.
There is no plugin-specific editor fallback in View mode. Requires `gio` (GLib).

The indicator in the bottom shortcut row shows the active mode and the `Ctrl+Tab`
shortcut. Switching modes keeps the search and selection intact. The chosen mode
lasts while the plugin is loaded; a shell restart returns to Edit mode.

## Previews

The preview follows the selection after a short pause, so holding an arrow
key doesn't decode every image you pass. It never takes keyboard focus.
Images are decoded in the background and scaled to the pane, so a large
photo never stays in memory at full resolution. Supported raster
formats include PNG, JPEG, GIF, WebP, BMP, TIFF, ICO,
ICNS and the PBM/PGM/PPM/XBM/XPM family. Small images are enlarged by a whole
factor without smoothing, so pixel art stays crisp. GIF and WebP animations
play only up to 0.5 megapixels. Qt decodes animation frames on the UI thread,
so larger animations show their first frame instead.

SVG previews use `rsvg-convert` (Arch: `librsvg`) outside the shell. It reads
up to 2 MiB of SVG over standard input, without a base URL for loading local
images. Rendering is limited to 2 seconds and 256 MiB of address space. The
pane receives a PNG at most 640 × 640 pixels and 2 MiB. Compressed SVGs,
failed renders and missing tools show a placeholder. `Enter` still opens the file.

Qt can recognize SVG content even under a different extension. A Python 3
helper checks raster signatures and passes Qt a sealed in-memory copy, so the
file cannot change between the check and the preview. Raster files above
32 MiB show a placeholder. The helper releases the snapshot when the selection
changes or the overlay closes. No preview files are written to disk.

Text files look like Omarchy's `ff` preview (`bat` with `BAT_THEME=ansi`): a
dim line-number gutter, then the first screenful of lines in your theme's
terminal colors, so they follow theme switches. Long lines are clipped, not
wrapped. The overlay runs `bat` itself, at most one process at a time and only
after the selection pause. A process for a selection you have moved past is
stopped and its output ignored. `file` must report a text encoding first, so
binaries, empty files and UTF-16 files show the placeholder, as do files that
can't be read or take longer than a couple of seconds. The process reads at
most 64 KiB of the file, keeps only the lines that fit (512 bytes of each),
runs under `timeout`, and its output is capped at 128 KiB, so a huge log or a
minified one-line bundle costs no more than a short file. Control characters
in the file, including its own color codes, show as `�` and are never
interpreted. Your `bat` config and `BAT_*` variables are ignored, so they can't
change the format. The file's path reaches the process over standard input,
and its name reaches `bat` through a file descriptor (bat picks the syntax by
name). Neither appears on a command line. The terminal palette is read once
per open with `omarchy-theme-color --all`.

PDFs and videos show a thumbnail when your desktop already made one, in
`${XDG_CACHE_HOME:-~/.cache}/thumbnails`, for example after you browsed the
folder in a file manager. The overlay never generates thumbnails. Without one,
the pane shows the file's name and type.

## State

The folder scope you last searched in — the query text up to and including its
last slash, e.g. `Ai-folders/voice-message-to-seer/` — is stored in
`${XDG_STATE_HOME:-$HOME/.local/state}/soufian.open-file/state.json`.
Reopening the overlay restores it, so you land back in that folder. The state
file is limited to 8 KiB and written atomically with mode `0600` inside a mode
`0700` plugin directory. No search query or result history is persisted.

Older versions also wrote an `index` cache here. It is no longer used and can
be deleted at any time.

## How it works

After a 150 ms typing debounce, the overlay runs

```bash
fd --type f --type d --hidden --no-ignore-vcs --exclude .git --exclude .cache …
```

into `fzf --scheme=path` in the current scope, with no index to build.
Results keep fzf's path-oriented ranking. Hidden entries are included and VCS
ignore rules are disabled, minus the excluded directories listed above.

Each search sends at most **300,000 paths or 32 MiB**, whichever comes first,
to `fzf`. If the cap cuts the candidate list short, the overlay shows partial
results and suggests narrowing the folder. The whole pipeline has **2 seconds**
to finish, with a further 250 ms before forced termination; a timeout discards
the results. `Tab` completion uses the same limits but only scans immediate
subfolders. These limits use GNU `timeout`, `head` and `gawk`, all included on
Omarchy. User fzf options are cleared so they cannot change the output
protocol. Search output is capped separately at 200 results and 256 KiB
before it reaches the overlay.

Typed queries and folder scopes never appear on a command line. `/proc/<pid>/cmdline`
is world-readable on Linux, which would expose searches to other local users
while they run, so the query and scope reach the search script over standard
input, and fzf receives the query as a quoted `--filter` option read from an
inherited file descriptor (fzf ≥ 0.47). On older fzf that option comes through
`FZF_DEFAULT_OPTS` instead, which `/proc/<pid>/environ` exposes only to your
own user. The saved folder scope is written to the state file over standard
input as well. Nothing you type is ever passed as a command line argument.

Pasting (`Ctrl+V`, `Shift+Insert`, middle click) never uses Qt's clipboard
read. On Wayland that read runs on the shell's GUI thread until the clipboard
owner closes its pipe, with no size cap. Instead, `wl-paste` runs in a subprocess
with a 1 s deadline and `head -c 4096`, and only the first line is inserted.
A search field holds at most 1024 characters.

## Development

The plugin uses the standard third-party overlay lifecycle: Omarchy injects the
scoped `shell` and public `manifest` facades, calls `open(payloadJson)` when the
overlay is summoned, and calls `close()` when it is hidden. The overlay is
loaded on demand and reports its state through `opened`.

The folder button is a second entry point (`FolderButton.qml`, kind
`bar-widget`). The bar host injects its scoped `bar` facade plus `moduleName`
and `settings`; the button summons the same overlay through the scoped `shell`
facade, falling back to `omarchy-shell shell toggle` when that facade is
unavailable. The entry point is deliberately **not** named `BarWidget.qml`:
a plugin-side QML file whose name matches the type it inherits (the `BarWidget`
base from `qs.Ui`) fails to load with `File name case mismatch`. `FolderButton.qml`
inherits `BarWidget` without shadowing the type name. Gotcha: after such a
failure the running shell keeps returning that error for every widget load from
the plugin directory until `omarchy restart shell` — renaming alone does not
clear it.

Run the tests on Linux with Python 3 and `rsvg-convert` installed:

```bash
node --test test/*.test.js
```

## License

[MIT](LICENSE) — the license keeps the original copyright notice of
[sgruendel/omarchy-fzf](https://github.com/sgruendel/omarchy-fzf).
