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

  function addToolbar() {
    if (document.getElementById("__dopame_toolbar")) return;
    var bar = document.createElement("div");
    bar.id = "__dopame_toolbar";
    bar.style.cssText =
      "position:fixed;right:16px;bottom:16px;z-index:2147483646;" +
      "display:flex;flex-direction:column;gap:8px;align-items:flex-end";

    var btnCss =
      "border:1px solid #bbb;background:#fafafa;color:#222;border-radius:999px;" +
      "padding:6px 14px;cursor:pointer;font:13px/1.2 system-ui;box-shadow:0 2px 8px rgba(0,0,0,.12)";

    var newWinBtn = document.createElement("button");
    newWinBtn.id = "__dopame_newwindow";
    newWinBtn.type = "button";
    newWinBtn.textContent = "新窗口";
    newWinBtn.title = "再开一个 TiddlyWiki 窗口，两个窗口共用同一份维基";
    newWinBtn.style.cssText = btnCss;
    newWinBtn.onclick = openSecondWindow;

    var paletteBtn = document.createElement("button");
    paletteBtn.id = "__dopame_palette_button";
    paletteBtn.type = "button";
    paletteBtn.textContent = "快速跳转";
    paletteBtn.title = "按关键字快速跳转条目 (Ctrl+K)";
    paletteBtn.style.cssText = btnCss;
    paletteBtn.onclick = showPalette;

    var exportBtn = document.createElement("button");
    exportBtn.id = "__dopame_export_button";
    exportBtn.type = "button";
    exportBtn.textContent = "导出 Markdown";
    exportBtn.title = "将维基条目导出为 Markdown";
    exportBtn.style.cssText = btnCss;
    exportBtn.onclick = showExport;

    var statsBtn = document.createElement("button");
    statsBtn.id = "__dopame_stats_button";
    statsBtn.type = "button";
    statsBtn.textContent = "维基统计";
    statsBtn.style.cssText = btnCss;
    statsBtn.onclick = showStats;

    bar.appendChild(newWinBtn);
    bar.appendChild(paletteBtn);
    bar.appendChild(exportBtn);
    bar.appendChild(statsBtn);
    document.body.appendChild(bar);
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

  // Quick-jump palette (Ctrl+K or "快速跳转" button).
  function showPalette() {
    var existing = document.getElementById("__dopame_palette");
    if (existing) {
      var existingInput = existing.querySelector("input");
      if (existingInput) existingInput.focus();
      return;
    }

    var overlay = document.createElement("div");
    overlay.id = "__dopame_palette";
    overlay.setAttribute("role", "dialog");
    overlay.setAttribute("aria-modal", "true");
    overlay.setAttribute("aria-label", "快速跳转");
    overlay.style.cssText =
      "position:fixed;inset:0;z-index:2147483647;background:rgba(0,0,0,.35);" +
      "display:flex;align-items:flex-start;justify-content:center;padding-top:12vh";

    var box = document.createElement("div");
    box.style.cssText =
      "width:min(520px,92vw);max-height:70vh;display:flex;flex-direction:column;" +
      "background:#fff;color:#222;border:1px solid #ccc;border-radius:12px;padding:14px 16px;" +
      "box-shadow:0 12px 32px rgba(0,0,0,.22);font:14px/1.5 system-ui";
    box.onclick = function (e) { e.stopPropagation(); };

    var header = document.createElement("div");
    header.style.cssText = "display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:10px";
    header.innerHTML = '<strong>快速跳转</strong>';
    var closeBtn = document.createElement("button");
    closeBtn.type = "button";
    closeBtn.setAttribute("aria-label", "关闭快速跳转");
    closeBtn.textContent = "✕";
    closeBtn.style.cssText = "border:0;background:transparent;font-size:16px;cursor:pointer;line-height:1";
    header.appendChild(closeBtn);

    var input = document.createElement("input");
    input.type = "search";
    input.setAttribute("aria-label", "搜索条目");
    input.placeholder = "输入关键字快速跳转条目…";
    input.style.cssText =
      "width:100%;box-sizing:border-box;padding:8px 10px;border:1px solid #bbb;border-radius:8px;font:14px system-ui";

    var list = document.createElement("div");
    list.style.cssText = "margin-top:10px;overflow-y:auto;display:flex;flex-direction:column;gap:4px;max-height:46vh";

    function close() {
      document.removeEventListener("keydown", onEsc, true);
      overlay.remove();
    }

    function navigateTo(title) {
      close();
      if (window.$tw && window.$tw.rootWidget) {
        window.$tw.rootWidget.dispatchEvent({ type: "tm-navigate", navigateTo: title });
      }
    }

    var currentMatches = [];
    function renderList() {
      list.innerHTML = "";
      currentMatches = [];
      var tw = window.$tw;
      if (!tw || !tw.wiki) {
        list.innerHTML = '<p style="margin:6px 0;color:#666">维基还在启动。</p>';
        return;
      }
      var q = input.value.trim().toLowerCase();
      var titles = tw.wiki.filterTiddlers("[!is[system]]");
      for (var i = 0; i < titles.length && currentMatches.length < 30; i++) {
        var title = titles[i];
        var tiddler = tw.wiki.getTiddler(title);
        var tags = (tiddler && tiddler.fields.tags) || [];
        var text = tw.wiki.getTiddlerText(title) || "";
        var tagStr = tags.join(" ");
        if (!q || title.toLowerCase().indexOf(q) !== -1 || tagStr.toLowerCase().indexOf(q) !== -1 || text.toLowerCase().indexOf(q) !== -1) {
          currentMatches.push({ title: title, tags: tags });
        }
      }
      if (!currentMatches.length) {
        list.innerHTML = '<p style="margin:6px 0;color:#666">没有匹配的条目。</p>';
        return;
      }
      currentMatches.forEach(function (item) {
        var btn = document.createElement("button");
        btn.type = "button";
        btn.style.cssText =
          "text-align:left;border:1px solid #eee;background:#fafafa;color:#222;border-radius:8px;" +
          "padding:8px 10px;cursor:pointer;display:flex;justify-content:space-between;align-items:center;gap:8px";
        var left = document.createElement("span");
        left.textContent = item.title;
        left.style.fontWeight = "500";
        btn.appendChild(left);
        if (item.tags.length) {
          var right = document.createElement("span");
          right.textContent = item.tags.join(", ");
          right.style.cssText = "font-size:12px;color:#666";
          btn.appendChild(right);
        }
        btn.onclick = function () { navigateTo(item.title); };
        list.appendChild(btn);
      });
    }

    function onEsc(e) {
      if (e.key === "Escape") {
        e.preventDefault();
        close();
      }
    }

    input.addEventListener("input", renderList);
    input.addEventListener("keydown", function (e) {
      if (e.key === "Enter" && currentMatches.length > 0) {
        e.preventDefault();
        navigateTo(currentMatches[0].title);
      }
    });
    closeBtn.onclick = close;
    overlay.onclick = close;
    document.addEventListener("keydown", onEsc, true);

    box.appendChild(header);
    box.appendChild(input);
    box.appendChild(list);
    overlay.appendChild(box);
    document.body.appendChild(overlay);
    renderList();
    setTimeout(function () { input.focus(); }, 0);
  }

  window.addEventListener("keydown", function (event) {
    if (!(event.ctrlKey || event.metaKey) || event.altKey) return;
    if (String(event.key).toLowerCase() !== "k") return;
    var target = event.target;
    var tag = target && target.tagName;
    if (tag === "INPUT" || tag === "TEXTAREA" || (target && target.isContentEditable)) return;
    event.preventDefault();
    showPalette();
  });

  // Export Markdown dialog ("导出 Markdown" button).
  function twTextToMarkdown(text) {
    return String(text || "")
      .split(/\r?\n/)
      .map(function (line) {
        var headingMatch = line.match(/^(!{1,6})\s*(.*)$/);
        if (headingMatch) {
          return "#".repeat(headingMatch[1].length) + " " + headingMatch[2];
        }
        var bulletMatch = line.match(/^(\*+)\s+(.*)$/);
        if (bulletMatch) {
          return "  ".repeat(bulletMatch[1].length - 1) + "- " + bulletMatch[2];
        }
        return line;
      })
      .join("\n");
  }

  function showExport() {
    var existing = document.getElementById("__dopame_export");
    if (existing) existing.remove();

    var tw = window.$tw;
    var titles = tw && tw.wiki ? tw.wiki.filterTiddlers("[!is[system]]") : [];
    var allTagsMap = {};
    titles.forEach(function (title) {
      var tiddler = tw.wiki.getTiddler(title);
      var tags = (tiddler && tiddler.fields.tags) || [];
      tags.forEach(function (tag) { allTagsMap[tag] = true; });
    });
    var allTags = Object.keys(allTagsMap).sort();

    var overlay = document.createElement("div");
    overlay.id = "__dopame_export";
    overlay.setAttribute("role", "dialog");
    overlay.setAttribute("aria-modal", "true");
    overlay.setAttribute("aria-label", "导出 Markdown");
    overlay.style.cssText =
      "position:fixed;inset:0;z-index:2147483647;background:rgba(0,0,0,.35);" +
      "display:flex;align-items:center;justify-content:center;padding:16px";

    var box = document.createElement("div");
    box.style.cssText =
      "width:min(640px,94vw);max-height:85vh;display:flex;flex-direction:column;gap:10px;" +
      "background:#fff;color:#222;border:1px solid #ccc;border-radius:12px;padding:16px;" +
      "box-shadow:0 12px 32px rgba(0,0,0,.22);font:14px/1.5 system-ui";
    box.onclick = function (e) { e.stopPropagation(); };

    var header = document.createElement("div");
    header.style.cssText = "display:flex;justify-content:space-between;align-items:center;gap:8px";
    header.innerHTML = "<strong>导出 Markdown</strong>";
    var closeTop = document.createElement("button");
    closeTop.type = "button";
    closeTop.setAttribute("aria-label", "关闭导出");
    closeTop.textContent = "✕";
    closeTop.style.cssText = "border:0;background:transparent;font-size:16px;cursor:pointer;line-height:1";
    header.appendChild(closeTop);

    var filterRow = document.createElement("div");
    filterRow.style.cssText = "display:flex;align-items:center;gap:8px";
    var filterLabel = document.createElement("label");
    filterLabel.textContent = "按标签筛选：";
    filterLabel.setAttribute("for", "__dopame_export_tag");
    var select = document.createElement("select");
    select.id = "__dopame_export_tag";
    select.setAttribute("aria-label", "按标签筛选");
    select.style.cssText = "border:1px solid #bbb;border-radius:6px;padding:4px 8px;font:13px system-ui";
    var allOpt = document.createElement("option");
    allOpt.value = "";
    allOpt.textContent = "全部条目";
    select.appendChild(allOpt);
    allTags.forEach(function (tag) {
      var opt = document.createElement("option");
      opt.value = tag;
      opt.textContent = tag;
      select.appendChild(opt);
    });
    filterRow.appendChild(filterLabel);
    filterRow.appendChild(select);

    var textarea = document.createElement("textarea");
    textarea.readOnly = true;
    textarea.setAttribute("aria-label", "Markdown 内容");
    textarea.style.cssText =
      "width:100%;height:300px;box-sizing:border-box;border:1px solid #ccc;border-radius:8px;" +
      "padding:10px;font:13px/1.5 ui-monospace,monospace;resize:vertical";

    var statusEl = document.createElement("p");
    statusEl.setAttribute("role", "status");
    statusEl.style.cssText = "margin:0;font-size:13px;color:#1b6e35;min-height:18px";

    var exportedCount = 0;
    function rebuildMarkdown() {
      var selectedTag = select.value;
      var blocks = [];
      titles.forEach(function (title) {
        var tiddler = tw.wiki.getTiddler(title);
        var tags = (tiddler && tiddler.fields.tags) || [];
        if (selectedTag && tags.indexOf(selectedTag) === -1) return;
        var text = tw.wiki.getTiddlerText(title) || "";
        var md = "# " + title + "\n\n";
        if (tags.length) md += "> 标签: " + tags.join(", ") + "\n\n";
        md += twTextToMarkdown(text).trim();
        blocks.push(md.trim());
      });
      exportedCount = blocks.length;
      textarea.value = blocks.join("\n\n---\n\n");
      statusEl.textContent = "";
    }

    var footer = document.createElement("div");
    footer.style.cssText = "display:flex;justify-content:flex-end;gap:8px";
    var copyBtn = document.createElement("button");
    copyBtn.type = "button";
    copyBtn.textContent = "复制 Markdown";
    copyBtn.style.cssText =
      "border:1px solid #0b57d0;background:#0b57d0;color:#fff;border-radius:6px;padding:6px 14px;cursor:pointer";
    var closeBtn = document.createElement("button");
    closeBtn.type = "button";
    closeBtn.textContent = "关闭";
    closeBtn.style.cssText =
      "border:1px solid #ccc;background:#f7f7f7;color:#222;border-radius:6px;padding:6px 14px;cursor:pointer";
    footer.appendChild(copyBtn);
    footer.appendChild(closeBtn);

    function close() {
      document.removeEventListener("keydown", onEsc, true);
      overlay.remove();
    }
    function onEsc(e) {
      if (e.key === "Escape") {
        e.preventDefault();
        close();
      }
    }

    select.onchange = rebuildMarkdown;
    copyBtn.onclick = function () {
      var md = textarea.value;
      var done = function () {
        statusEl.textContent = "已复制 " + exportedCount + " 条笔记的 Markdown";
      };
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(md).then(done).catch(function () {
          textarea.select();
          document.execCommand("copy");
          done();
        });
      } else {
        textarea.select();
        document.execCommand("copy");
        done();
      }
    };
    closeTop.onclick = close;
    closeBtn.onclick = close;
    overlay.onclick = close;
    document.addEventListener("keydown", onEsc, true);

    rebuildMarkdown();
    box.appendChild(header);
    box.appendChild(filterRow);
    box.appendChild(textarea);
    box.appendChild(statusEl);
    box.appendChild(footer);
    overlay.appendChild(box);
    document.body.appendChild(overlay);
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", addToolbar);
  } else {
    addToolbar();
  }
})();


