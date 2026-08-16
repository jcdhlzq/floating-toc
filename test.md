# Floating TOC 测试文档

这是用于测试 Floating TOC 插件的示例文档。文档包含多级标题、长短不一的章节，便于验证滚动高亮、吸附/展开、窄屏自动吸附等行为。

## 第一章 快速开始

### 1.1 安装

打开任意 Markdown 文件，按下 `Cmd+Shift+V`（macOS）或 `Ctrl+Shift+V`（Windows/Linux）即可打开预览，TOC 面板会出现在预览右上角。

### 1.2 基本操作

- 点击面板头部的 `»` 按钮吸附到右边缘；
- 吸附状态下点击竖排 **TOC** 标签恢复展开；
- 点击目录条目跳转到对应标题。

### 1.3 滚动归属

默认滚轮滚动页面；鼠标移入 TOC 面板或点击面板后，滚轮滚动目录；移出面板或点击面板外部后恢复页面滚动。

## 第二章 高亮行为

### 2.1 当前标题高亮

滚动页面时，当前所在章节会在 TOC 中高亮显示。高亮条左侧带有强调色竖线，深浅色主题下自动适配。

### 2.2 首尾标题处理

- 页面位于第一个标题之前时，高亮第一个标题；
- 页面滚动到底部（滚不动）时，高亮最后一个标题；
- 不足一屏的短文档不会错误地高亮最后一个标题。

### 2.3 图片与布局变化

图片异步加载导致标题位置变化后，高亮仍应与实际滚动位置保持一致。

## 第三章 窄屏自动吸附

### 3.1 触发条件

当预览宽度 ≤ 350px（面板宽 300px + 余量 50px）时，滚动页面会自动把面板吸附到右边缘。

### 3.2 恢复行为

滚动停止约 250ms 后，面板恢复到滚动前的状态：之前是展开的恢复展开，之前是吸附的保持吸附。

### 3.3 用户意图优先

滚动会话进行中若用户手动点击展开/吸附，本次会话内自动吸附逻辑让位。

## 第四章 长内容滚动测试

### 4.1 第一节

Lorem ipsum dolor sit amet, consectetur adipiscing elit. Sed do eiusmod tempor incididunt ut labore et dolore magna aliqua. Ut enim ad minim veniam, quis nostrud exercitation ullamco laboris nisi ut aliquip ex ea commodo consequat.

Duis aute irure dolor in reprehenderit in voluptate velit esse cillum dolore eu fugiat nulla pariatur. Excepteur sint occaecat cupidatat non proident, sunt in culpa qui officia deserunt mollit anim id est laborum.

```python
def hello():
    print("长代码块用于撑开页面高度")
    for i in range(10):
        print(i)
```

### 4.2 第二节

Sed ut perspiciatis unde omnis iste natus error sit voluptatem accusantium doloremque laudantium, totam rem aperiam, eaque ipsa quae ab illo inventore veritatis et quasi architecto beatae vitae dicta sunt explicabo.

Nemo enim ipsam voluptatem quia voluptas sit aspernatur aut odit aut fugit, sed quia consequuntur magni dolores eos qui ratione voluptatem sequi nesciunt.

1. 列表项一
2. 列表项二
3. 列表项三

### 4.3 第三节

Neque porro quisquam est, qui dolorem ipsum quia dolor sit amet, consectetur, adipisci velit, sed quia non numquam eius modi tempora incidunt ut labore et dolore magnam aliquam quaerat voluptatem.

> 引用块：测试 TOC 在不同内容元素间的滚动表现。

#### 4.3.1 四级标题示例

四级标题用于验证层级缩进。TOC 中以文档最小标题级别为基准缩进。

##### 4.3.1.1 五级标题示例

五级标题进一步验证深层缩进。

## 第五章 边界场景

### 5.1 连续短章节

### 5.2 紧挨着的标题

### 5.3 几乎无内容

### 5.4 标题很多的区域

这几个连续短章节用于测试 scroll-spy 在标题密集区域的判定是否稳定、高亮是否会来回跳动。

## 第六章 表格与代码

### 6.1 表格

| 功能 | 触发方式 | 预期行为 |
| --- | --- | --- |
| 展开 | 点击 TOC 标签 | 面板展开 |
| 吸附 | 点击 `»` | 面板贴边显示 TOC 字样 |
| 高亮 | 滚动页面 | 当前标题高亮 |
| 窄屏吸附 | 拖窄预览并滚动 | 滚动时吸附，停滚恢复 |

### 6.2 代码块

```javascript
function demo() {
  const toc = document.getElementById('floating-toc');
  console.log(toc ? 'TOC 已注入' : 'TOC 未找到');
}
```

## 第七章 收尾

### 7.1 倒数第二章节

接近文档末尾，继续向下滚动验证"滚到底部高亮最后一个标题"的行为。

### 7.2 最后的机会

再往下就是最后一个标题了。

## 第八章 最后一个标题

这是文档的最后一个标题。当页面滚动到底部时，TOC 中应高亮本节；即使本节的实际位置还没有到达视口顶部判定线。
