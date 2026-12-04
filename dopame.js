// Injected into TiddlyWiki's page by the Dopame wrapper (server.ts).
//
// 1. Dopame's window.confirm() always returns false, so TiddlyWiki's "delete tiddler" and
//    "close a tiddler with unsaved changes" prompts silently do nothing. This app has no native
//    dialogs to fall back on, so confirmation is accepted here; the README says so.
// 2. It registers the actions declared in acde.config.jsonc, so the system agent can create,
//    search and read tiddlers without clicking through the UI.
(function () {
  window.confirm = function () {
    return true;
  };

  function whenTw() {
    return new Promise(function (resolve) {
      var tries = 0;
      (function poll() {
        if (window.$tw && window.$tw.wiki) return resolve(window.$tw);
        if (++tries > 200) return resolve(null);
        setTimeout(poll, 100);
      })();
    });
  }

  function jsonHeaders() {
    // TiddlyWiki's server refuses writes without this header (its CSRF check).
    return { "Content-Type": "application/json", "X-Requested-With": "TiddlyWiki" };
  }

  async function putTiddler(fields) {
    var response = await fetch("/recipes/default/tiddlers/" + encodeURIComponent(fields.title), {
      method: "PUT",
      headers: jsonHeaders(),
      body: JSON.stringify(fields)
    });
    if (!response.ok) throw new Error(response.status + " " + response.statusText);
  }

  async function register() {
    var actions;
    try {
      actions = (await import("acde:actions")).actions;
    } catch (error) {
      return; // not running inside Dopame
    }
    if (!actions) return;
    var tw = await whenTw();

    actions.handle("create_tiddler", async function (args) {
      var title = String(args.title || "").trim();
      var text = String(args.text || "");
      if (!title) return { error: { code: "bad_args", message: "缺少条目名（title）。" } };
      var tags = Array.isArray(args.tags) ? args.tags.map(String).filter(Boolean) : [];
      var fields = { title: title, text: text, tags: tags, type: "text/vnd.tiddlywiki" };
      try {
        await putTiddler(fields);
      } catch (error) {
        return { error: { code: "create_failed", message: String(error) } };
      }
      if (tw) {
        try {
          tw.wiki.addTiddler(new tw.Tiddler(fields));
        } catch (error) {
          /* the server copy is saved; the page catches up on its next sync */
        }
      }
      return {
        ok: true,
        output: {
          title: title,
          tags: tags,
          message: "已创建条目“" + title + "”。"
        }
      };
    });

    actions.handle("search_tiddlers", async function (args) {
      var query = String(args.query || "").trim().toLowerCase();
      var limit = Math.min(Math.max(Number(args.limit || 10) || 10, 1), 50);
      if (!tw) return { error: { code: "not_ready", message: "维基还在启动，请稍后再试。" } };
      var titles = tw.wiki.filterTiddlers("[!is[system]]");
      var matches = [];
      for (var i = 0; i < titles.length && matches.length < limit; i++) {
        var title = titles[i];
        var text = tw.wiki.getTiddlerText(title) || "";
        if (!query || title.toLowerCase().indexOf(query) !== -1 || text.toLowerCase().indexOf(query) !== -1) {
          var tiddler = tw.wiki.getTiddler(title);
          var tags = tiddler ? tiddler.fields.tags : [];
          matches.push({
            title: title,
            tags: (tags || []).map(String),
            excerpt: text.replace(/\s+/g, " ").slice(0, 120)
          });
        }
      }
      return {
        ok: true,
        output: {
          count: matches.length,
          tiddlers: matches,
          message: query ? "按“" + query + "”找到 " + matches.length + " 个条目。" : "共 " + matches.length + " 个条目。"
        }
      };
    });

    actions.handle("get_tiddler", async function (args) {
      var title = String(args.title || "").trim();
      if (!title) return { error: { code: "bad_args", message: "缺少条目名（title）。" } };
      if (!tw) return { error: { code: "not_ready", message: "维基还在启动，请稍后再试。" } };
      var text = tw.wiki.getTiddlerText(title);
      if (text === undefined) return { error: { code: "not_found", message: "没有名为“" + title + "”的条目。" } };
      var tiddler = tw.wiki.getTiddler(title);
      var tags = tiddler ? (tiddler.fields.tags || []).map(String) : [];
      return { ok: true, output: { title: title, text: text, tags: tags } };
    });
  }

  void register();

  // Ctrl+N: the window has no menu bar, so give "new tiddler" a keyboard shortcut.
  window.addEventListener("keydown", function (event) {
    if (!(event.ctrlKey || event.metaKey) || event.altKey) return;
    if (String(event.key).toLowerCase() !== "n") return;
    var target = event.target;
    var tag = target && target.tagName;
    if (tag === "INPUT" || tag === "TEXTAREA" || (target && target.isContentEditable)) return;
    var button = document.querySelector('button[aria-label="new tiddler"]');
    event.preventDefault();
    if (button) {
      button.click();
    } else if (window.$tw && window.$tw.rootWidget) {
      window.$tw.rootWidget.dispatchEvent({ type: "tm-new-tiddler" });
    }
  });

  // A small "wiki stats" panel. Dopame apps are their own windows, so this is plain DOM on top of
  // TiddlyWiki's page rather than a TiddlyWiki widget.
  function countStats() {
    var tw = window.$tw;
    if (!tw || !tw.wiki) return null;
    var titles = tw.wiki.filterTiddlers("[!is[system]]");
    var tagCounts = {};
    titles.forEach(function (title) {
      var tiddler = tw.wiki.getTiddler(title);
      var tags = (tiddler && tiddler.fields.tags) || [];
      tags.forEach(function (tag) {
        tagCounts[tag] = (tagCounts[tag] || 0) + 1;
      });
    });
    var languages = Object.keys(tagCounts)
      .map(function (tag) {
        return { tag: tag, count: tagCounts[tag] };
      })
      .sort(function (a, b) {
        return b.count - a.count || a.tag.localeCompare(b.tag);
      })
      .slice(0, 8);
    return { total: titles.length, tags: languages };
  }

  function showStats() {
    var stats = countStats();
    var panel = document.getElementById("__dopame_stats");
    if (!panel) {
      panel = document.createElement("div");
      panel.id = "__dopame_stats";
      panel.setAttribute("role", "dialog");
      panel.setAttribute("aria-modal", "false");
      panel.setAttribute("aria-label", "维基统计");
      panel.style.cssText =
        "position:fixed;right:16px;bottom:16px;z-index:2147483647;min-width:260px;" +
        "background:#fff;color:#222;border:1px solid #ccc;border-radius:10px;padding:14px 16px;" +
        "box-shadow:0 8px 24px rgba(0,0,0,.18);font:14px/1.5 system-ui;text-align:left";
      document.body.appendChild(panel);
    }
    var rows = "";
    if (stats) {
      rows =
        '<p style="margin:0 0 8px"><strong>条目总数：</strong>' + stats.total + "</p>" +
        "<p style=\"margin:0 0 4px\">按标签：</p>" +
        (stats.tags.length
          ? "<ul style=\"margin:0 0 8px;padding-left:18px\">" +
            stats.tags
              .map(function (row) {
                return "<li>" + escapeHtml(row.tag) + " — " + row.count + "</li>";
              })
              .join("") +
            "</ul>"
          : '<p style="margin:0 0 8px;color:#666">还没有标签</p>');
    } else {
      rows = '<p style="margin:0 0 8px">维基还在启动。</p>';
    }
    panel.innerHTML =
      '<div style="display:flex;justify-content:space-between;align-items:center;gap:12px">' +
      '<strong>维基统计</strong>' +
      '<button type="button" id="__dopame_stats_close" aria-label="关闭统计" ' +
      'style="border:0;background:transparent;font-size:16px;cursor:pointer;line-height:1">✕</button>' +
      "</div>" +
      rows +
      '<button type="button" id="__dopame_stats_refresh" ' +
      'style="border:1px solid #ccc;background:#f7f7f7;border-radius:6px;padding:2px 10px;cursor:pointer">刷新</button>';
    document.getElementById("__dopame_stats_close").onclick = function () {
      panel.remove();
    };
    document.getElementById("__dopame_stats_refresh").onclick = showStats;
  }

  function escapeHtml(value) {
    return String(value).replace(/[&<>"']/g, function (character) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[character];
    });
  }

  function addStatsButton() {
    if (document.getElementById("__dopame_stats_button")) return;
    var button = document.createElement("button");
    button.id = "__dopame_stats_button";
    button.type = "button";
    button.textContent = "维基统计";
    button.style.cssText =
      "position:fixed;right:16px;bottom:16px;z-index:2147483646;border:1px solid #bbb;" +
      "background:#fafafa;color:#222;border-radius:999px;padding:6px 14px;cursor:pointer;" +
      "font:13px/1.2 system-ui;box-shadow:0 2px 8px rgba(0,0,0,.12)";
    button.onclick = showStats;
    document.body.appendChild(button);
  }

  // Dopame has no launcher gesture for a second window: an app opens one with acde:open.
  // The config allows it (multiple + capabilities.open) and this button asks for it.
  function openSecondWindow() {
    import("acde:open")
      .then(function (module) {
        return module.open("tiddlywiki");
      })
      .catch(function (error) {
        var panel = document.getElementById("__dopame_stats");
        if (panel) panel.textContent = "打不开新窗口：" + String(error);
        else alert("打不开新窗口：" + String(error));
      });
  }

  function addNewWindowButton() {
    if (document.getElementById("__dopame_newwindow")) return;
    var button = document.createElement("button");
    button.id = "__dopame_newwindow";
    button.type = "button";
    button.textContent = "新窗口";
    button.title = "再开一个 TiddlyWiki 窗口，两个窗口共用同一份维基";
    button.style.cssText =
      "position:fixed;right:16px;bottom:56px;z-index:2147483646;border:1px solid #bbb;" +
      "background:#fafafa;color:#222;border-radius:999px;padding:6px 14px;cursor:pointer;" +
      "font:13px/1.2 system-ui;box-shadow:0 2px 8px rgba(0,0,0,.12)";
    button.onclick = openSecondWindow;
    document.body.appendChild(button);
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", function () {
      addStatsButton();
      addNewWindowButton();
    });
  } else {
    addStatsButton();
    addNewWindowButton();
  }
})();


