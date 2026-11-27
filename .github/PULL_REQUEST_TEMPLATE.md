# Pull Request

## 改了什么 / What changed

<!-- 一句话说明这个 PR 解决什么 -->

## 检查清单 / Checklist

- [ ] `npm test` 通过（功能 + 发布边界）
- [ ] 按 `AGENTS.md` 的「改完的自检顺序」执行（动了 `lib/` 连跑两次）
- [ ] 动了 `data/` 或 `vendor/` 时已更新 `THIRD_PARTY.md` 的来源与许可
- [ ] 动了工具名、参数或枚举时已标注破坏性影响（这些是模型可见契约）
- [ ] 动了文档时 `npm run check:docs` 通过（登记 / 链接 / 命令 / 措辞 / CHANGELOG 结构）
- [ ] 文档改动已按 `AGENTS.md` 的「文档」表核对出处；新增或改名文档已登记该表

## 验证方式 / How verified

<!-- 贴出实际命令与输出摘要（npm test / npm run release:check / npm run test:coverage），不写“本地测过” -->
