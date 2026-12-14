import QtQuick
import Quickshell.Io

// Keep the helper's sealed snapshot alive for Qt's asynchronous reads,
// including later animation frames. No selected file URL goes to Qt.
Item {
  id: root

  property string path: ""
  property string url: ""
  property bool pending: false
  property int generation: 0

  onPathChanged: {
    generation++
    watchdog.stop()
    url = ""
    if (worker.running) worker.running = false
    pending = path !== ""
    if (!pending) return
    worker.exec(["/usr/bin/python3", "-I", "-S",
      decodeURIComponent(String(Qt.resolvedUrl("image-preview.py")).slice(7))])
    watchdog.restart()
  }

  Process {
    id: worker
    property int startedGen: 0
    stdinEnabled: true
    onStarted: {
      // The previous process can still report output after exec().
      startedGen = root.generation
      write(JSON.stringify(root.path) + "\n")
    }
    stdout: SplitParser {
      onRead: function(fd) {
        if (worker.startedGen !== root.generation || !root.pending || !/^[0-9]{1,6}$/.test(fd)) return
        watchdog.stop()
        root.url = "file:///proc/" + worker.processId + "/fd/" + fd
        root.pending = false
      }
    }
    onExited: {
      if (startedGen !== root.generation) return
      watchdog.stop()
      root.url = ""
      root.pending = false
    }
  }

  Timer {
    id: watchdog
    interval: 3500
    onTriggered: {
      root.generation++
      root.pending = false
      worker.running = false
    }
  }
}
