# 词表包格式（Word Pack）

词表是**可插拔数据包**：内置四级词表只是其中一个包。任何人都可以按本
格式准备自己的词表包，用导入脚本装进应用，再在前端「词表分级」里勾选
启用哪些学段。新词只从已启用的分级里出；已学词的复习不受分级开关影响。

## 文件格式

一个词表包是一个 JSON 文件（建议命名 `<id>.pack.json`）：

```json
{
  "id": "example-junior",
  "level": "初中",
  "name": "初中示例词表包",
  "version": 1,
  "source": "释义/音标出自 ECDICT（MIT）；例句为本项目自写",
  "license": "MIT",
  "words": [
    {
      "en": "apple",
      "zh": "n. 苹果",
      "phonetic": "/ˈæpl/",
      "sentences": [["I eat an apple every day.", "我每天吃一个苹果。"]],
      "hook": ""
    }
  ]
}
```

字段说明：

| 字段 | 必填 | 说明 |
| --- | --- | --- |
| `id` | 是 | 包的唯一标识（小写字母、数字、连字符）。重复导入同一 `id` 会覆盖旧包 |
| `level` | 是 | 分级，只能取：`小学` / `初中` / `高中` / `四级` / `六级` / `考研` / `专业` |
| `name` | 是 | 展示名 |
| `version` | 否 | 包版本（整数），缺省 1 |
| `source` / `license` | 否 | 数据来源与授权说明。**导入他人数据前请先核对授权**，见 `DATA_LICENSES.md` |
| `words[].en` | 是 | 英文单词（同包内按 `en` 去重，大小写不敏感） |
| `words[].zh` | 是 | 中文释义 |
| `words[].phonetic` | 否 | 音标，建议带 `/…/` |
| `words[].sentences` | 否 | 例句数组，每条为 `[英文, 中文]`，最多取 2 条；可省略。**只收自制或已获授权的例句**，请勿导入商业词典的原文例句 |
| `words[].hook` | 否 | 联想画面（记忆钩子）一句话；可省略 |

## 导入

```bash
node scripts/import-pack.js packs/example-junior.pack.json
# 自定义数据目录：
DATA_DIR=/path/to/data node scripts/import-pack.js your.pack.json
```

导入脚本会校验格式并把包写入 `DATA_DIR/packs/<id>.json`。导入是**幂等**的：
重复导入同一包只更新词条内容；学习进度按单词本身存储，**不会被导入覆盖
或清零**。导入后刷新页面即可在「词表分级」里看到新分级。

## 已核清与未核清的分级来源

见仓库根目录 `DATA_LICENSES.md` 第二节：初中/高中/四级/六级/考研可由
ECDICT（MIT）标签集生成；小学、专业（专四/专八）暂无已核清授权的开源
来源，仓库不内置这两档的数据，只保留本格式与导入通道。
