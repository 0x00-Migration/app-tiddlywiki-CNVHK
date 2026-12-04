# TiddlyWiki for Dopame OS

TiddlyWiki 是「非线性笔记」：一个条目（tiddler）一篇，条目之间用链接、标签串起来。
这个仓库把 TiddlyWiki 的**服务器版**整包搬进 Dopame OS 应用：维基跑在应用自己的后端里，
每个条目在应用数据目录里存成一个 `.tid` 文件。

## 原项目

- 地址：https://github.com/TiddlyWiki/TiddlyWiki5
- 版本：提交 `d6613220f3827d2891dd0ca738108541e7ffc1e0`（2026-12-03，`package.json` 里的版本是 `5.5.0-prerelease`）
- 许可证：BSD-3-Clause，见 `tiddlywiki/license`（原样保留）
- 用的是官方 `editions/server` 这个「客户端-服务器」版本：带 `tiddlyweb`（浏览器和服务端同步）和
  `filesystem`（每条笔记存成一个文件）两个插件

## 改了什么

TiddlyWiki 不是能打包成一个文件的程序：它启动时按路径 `require` 自己的 `core/`、`plugins/`、`themes/`
模块，`acdev build` 的单文件后端装不下。所以这里的做法是**不改 TiddlyWiki 源码**，由一层很薄的后端把它
作为子进程拉起来再反向代理。

1. **整包带上 TiddlyWiki**：`tiddlywiki/` 目录是原项目的 `boot`、`core`、`core-server`、`plugins`、
   `themes`、`languages`、`licenses`、`tiddlywiki.js`、`package.json` 和 `license`，共约 11 MB，
   原样不动。
2. **`server.ts` 是后端**：它把 TiddlyWiki 当子进程启动（`bun tiddlywiki.js <wiki> --server <port> "" … 127.0.0.1`），
   只绑 127.0.0.1 的随机空闲端口，把这个端口的请求原样代理给窗口；页面和 `/recipes/...` 接口都同源。
   子进程挂了会自动重启。
3. **维基目录放数据目录**：首次启动时把 `wiki-template/`（`tiddlywiki.info` 加两个配置条目）复制到
   `$ACDE_APP_DATA/wiki`，之后所有 `.tid`（含粘贴进来的图片文件）都写在那里；安装目录只读。
4. **编辑器换掉**（`wiki-template/tiddlers/$__config_TextEditor_EnableToolbar.tid`）：TiddlyWiki 带工具栏的
   编辑器是 iframe（`FramedEngine`），Dopame 的页面里用不了，新建条目时会直接抛 `Cannot read properties of
   undefined (reading 'open')`。关掉工具栏后改用 textarea 引擎（`$:/config/EditorType = simple`），可以正常输入。
5. **`confirm()` 补丁**（`dopame.js`）：TiddlyWiki 删除条目、关闭有未保存改动的条目时会 `window.confirm()`，
   Dopame 里它恒为 `false`，操作会静默失败。注入的脚本把它换成直接确认（这个应用里没有系统对话框可用，
   所以删除是立即生效的，README 里写明）。
6. **`dopame.js` 也注册总管能调用的动作**（见下）。
7. **首屏等待**：TiddlyWiki 启动要几秒（第一次还要写初始条目）。后端把窗口打开时的第一个请求等到就绪再代理。
   这里刻意**不用**「先返回一个会自动刷新的加载页」——页面一刷新，运行时就把后端停掉再拉起来，会死循环。

## 服务

- 随包带的：无。TiddlyWiki 的解释器就是 Bun 本身，脚本随应用带上。
- 现场安装的：无。
- 存储：`$ACDE_APP_DATA/wiki/tiddlers/`，每个条目一个 `.tid` 文件；拖进来的图片按原文件名单独存成文件
  （另有同名 `.meta` 记录类型）。
- 端口：后端 `listen(3000)` 由运行时改成应用私有套接字；TiddlyWiki 子进程只绑 `127.0.0.1` 的一个空闲端口，
  由后端代理，外部连不上。

## 核心功能怎么验

1. **打开就是服务器版维基**
   打开应用 → 标题是「My TiddlyWiki — a non-linear personal web notebook」 → 右栏顶部有三个图标
   （新建 `+`、控制面板齿轮、**Server status 云朵**），侧栏标签是 Open / Recent / Tools / More，
   不是单文件版的「保存」按钮。点云朵能看到服务器状态（这是服务器版独有的）。
2. **新建、编辑、删除条目（含标签），同步状态显示已保存，`.tid` 文件跟着变**
   点侧栏的 `+` → 标题填「界面创建的笔记」，正文填几句话，标签框输入 `dopame` 回车 → 点右上角的
   ✓（Confirm changes to this tiddler）。侧栏出现这个条目，标签 `dopame` 显示在标题下面。
   到应用数据目录 `wiki/tiddlers/` 下能看到「界面创建的笔记.tid」，里面是 `tags: dopame` 和正文。
   再编辑它（点铅笔改正文）→ ✓ → 同一个文件内容更新。
   打开条目的 `⋯`（more）→ `delete` → 条目消失，对应 `.tid` 文件也删掉。
3. **两个窗口**
   配置里按文档开了 `multiple: true`，并在 `capabilities.open` 里列了应用自己的 id；页面右下角
   有「新窗口」按钮，它用 `acde:open` 的 `open('tiddlywiki')` 再开一个窗口。两个窗口连同一个后端，
   窗口 A 新建的条目，窗口 B 同步后出现。
   **这一条我没在开发环境里真正验出来**：`acdev dev ... --desktop` 的桌面启动器点第二次会复用它
   已经开着的窗口，`open()` 也 resolve 成已有窗口（`instance: 1`），所以第二个窗口开不出来。
   配置是照文档写的，但我只验证到"按钮调用了 open 且没有报 403"。
4. **拖入图片，单独文件保存，重开还在**
   把一张 PNG 拖进窗口 → 出现「These tiddlers are ready to import:」→ 点 `Import` →
   `wiki/tiddlers/` 下出现 `test-image.png` 和 `test-image.png.meta`，条目里能看到这张图。
   关掉窗口再打开应用，图片条目还在。
5. **按标签查看、搜索找到内容**
   搜索框输入 `Dopame` → 出现「Dopame 笔记」的结果链接，点开就是那一条。
   点条目上的标签 `dopame` → 弹出菜单，列出带这个标签的条目。

## 新功能

原项目没有、这个 Dopame 版本新加的：

1. **Ctrl+N 新建条目**（`dopame.js`）：Dopame 的窗口没有菜单栏，按 Ctrl+N 等于点侧栏的 `+`
   （焦点在输入框里时不抢键）。验证：点一下页面空白处，按 Ctrl+N → 出现「Draft of 'New Tiddler'」。
2. **维基统计**（`dopame.js`，右下角「维基统计」按钮）：显示条目总数和按标签的分布，可以刷新。
   验证：点右下角「维基统计」→ 面板显示「条目总数：N」和标签列表；新建一个带标签的条目后再点「刷新」，
   数字变大。
3. **快速跳转**（`dopame.js`，`Ctrl+K` 或右下角「快速跳转」按钮）：按关键字实时过滤所有非系统条目的标题、
   标签和正文，回车或点击即可直接跳转到对应条目，适合无地址栏/多条目下的快速切换。
   验证：按 `Ctrl+K` 或点右下角「快速跳转」→ 输入关键字 → 回车或点击命中条目 → 页面打开该条目。
4. **导出 Markdown**（`dopame.js`，右下角「导出 Markdown」按钮）：将维基里的非系统条目转换为标准
   Markdown（支持按标签筛选、将常见 wiki 标题与列表语法转为 Markdown），一键复制到剪贴板。
   验证：点右下角「导出 Markdown」→ 切换「按标签筛选」→ 点「复制 Markdown」→ 出现「已复制 N 条笔记的 Markdown」。

## 总管

- **总管能操作**：TiddlyWiki 的界面是原生 DOM，按钮都有可读的名字（`new tiddler`、`control panel`、
  `Confirm changes to this tiddler`、`Delete this tiddler`、`tag name`、`Type the text for this tiddler`、
  `open in new window` …），总管的可访问性树能直接按名字点。
- **总管能调用**（`acde.config.jsonc` 的 `actions` + `dopame.js`）：
  - `create_tiddler`：新建条目（条目名、正文、标签）。
  - `search_tiddlers`：按关键字搜条目名和正文，返回命中列表。
  - `get_tiddler`：按条目名读出正文和标签。

  ```
  acdev action tiddlywiki create_tiddler -    # 从标准输入给 {"title":"…","text":"…","tags":["…"]}
  acdev action tiddlywiki search_tiddlers -
  acdev action tiddlywiki get_tiddler -
  ```

## AI 工具

- 使用了 **DeepSeek Harness**（DeepSeek 模型驱动的编码 agent）做迁移：读 Dopame 文档、
  写子进程代理和后端补丁、跑 `acdev check` / `acdev build` / `acdev dev` + `inspect`/`act`/`shot` 自测。
- 没有把未公开的开发文档贴给外部 AI 工具。

## 已知问题

- 条目编辑没有工具栏（加粗、标题这些按钮），因为工具栏那版编辑器是 iframe，Dopame 里跑不起来；
  正文照样可以写，wiki 语法手动敲。这是这一版最明显的取舍。
- `confirm()` 被换成直接确认：删除条目、关闭有未保存改动的条目都不会再问，操作立即生效。
- 第一次打开要等几秒（TiddlyWiki 启动 + 写初始条目），这期间窗口是空白的。
- 两个窗口之间的同步靠 TiddlyWiki 自己的轮询（不是即时推送），等几秒才出现。
- 界面是英文的：`editions/server` 本身没装中文语言包（`languages/` 目录随包带上了，但没有启用）。

## 怎么开发

```
bun install
acdev dev
```

改了 `dopame.js` 或 `server.ts` 要重新 `acdev dev`（子进程占着会话目录，热重载会报 EBUSY）。

