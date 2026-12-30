一句话：floating-toc 插件只是往 Markdown 预览页面里注入了一个小脚本和一份样式。脚本负责读标题、生成目录，再借助浏览器原生的 DOM 和滚动 API 完成跳转与高亮，没有重写 Markdown 渲染。

拆成四步看：

1. 把标题变成有“门牌号”的列表
   - 在预览 DOM 里扫描 h1~h6，取文字内容。
   - 如果标题本身没有 id，就自动补一个唯一 id（如 ftoc-0-xxx），并记下 id -> 标题元素 的对应关系。
   - 有了唯一 id，目录项和正文标题才能意义对应————后面所有“精确”都靠这个。
2. 画一个悬浮目录
   - 按标题级别（h1/h2/h3...）用栈整理成树状结构，再渲染成嵌套列表。
   - 面板用 CSS position: fixed 固定在右侧，内部 overflow-y: auto 自己滚动，所以不随正文滚走。
3. 点选跳转：直接调用浏览器滚动
   - 每个目录项绑定自己的标题 id。
   - 点击时执行 document.getElementById(id).scrollIntoView({behavior: 'smooth'})，浏览器会精确滚动到该标题的位置。
   - 同时立刻把这一项标成高亮，并锁住滚动监听 1 秒————否则平滑滚动经过中间一堆标题时，高亮会被滚动监听中途改掉。
4. 滚动跟随：判断当前读到哪里
   - 监听页面 scroll，用 requestAnimationFrame 让一段滚动里只计算一帧，避免卡顿。
   - 遍历所有标题的 getBoundingClientRect().top（相对视口顶部的距离），找到最后一个已经越过视口上方 25% 线的标题，它就是当前章节。
   - 高亮对应目录项，并让这一项在目录内部自动露出来（scrollIntoView({block:'nearest'})）。此外，VSCode 每次刷新预览会触发 vscode.markdown.updateContent，脚本收到后重建目录；折叠、显隐状态存在 localStorage 里。

总结成一条链路：标题 -> 唯一 id -> 目录项绑定 id -> 点击用 scrollIntoView 精准跳转 -> 滚动时用 getBoundingClientRect 反查当前标题 -> 高亮目录项。