# 发布到 GitHub 与 DSH 社区索引

DSH 没有官方插件市场。「上架」指进入社区索引 **awesome-dsh-plugin**——dsh-market 面板的「插件市场」与「发现」页都读它。

收录条件（自动检查）：仓库根有 `dsh.bundle`、真实可用代码、仓库创建满 1 天、加 `dsh-plugin` topic、描述属实、卡片图标为 180×180 位图。

## 1. 推到 GitHub

仓库：`https://github.com/Smazinge/dsh-quark-backup`（public，不勾 README/License 初始化）。

```bash
git remote add origin https://github.com/Smazinge/dsh-quark-backup.git
git push -u origin main
git push origin v1.0.0
```

推送后到仓库 **About → Topics** 加 `dsh-plugin`。

## 2. 发到 npm

```bash
npm publish
npm view dsh-quark-backup dist-tags.latest   # 应等于 1.0.0
npm view dsh-quark-backup dist.tarball       # 该地址应能下载
```

镜像滞后（国内默认走 npmmirror）时触发同步：

```bash
curl -X PUT https://registry.npmmirror.com/dsh-quark-backup/sync
```

## 3. 提 PR 进社区索引

目标：<https://github.com/awesome-dsh-plugin/awesome-dsh-plugin>

新增一个文件 `data/plugins/Smazinge__dsh-quark-backup.yml`，内容见本仓库 `market/awesome-dsh-plugin.yml`。

要点：文件名等于 url 的 slug；category 为 `tools`；描述与代码一致；图标用 180×180 位图的 raw 链接；一个 PR 最多 3 条。

## 4. 收录之后

合并后网站自动重建，dsh-market 即可搜到。之后发新版只需 `npm publish`，版本号由索引站抓取。
