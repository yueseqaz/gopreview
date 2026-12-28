# 参与贡献 / Contributing

## 环境 / Setup

- Go 1.24+
- 浏览器回归测试需要 Python 和 Playwright / Python and Playwright for browser tests
- 只有更新渲染库时需要 npm / npm only for updating vendored libraries

```sh
go vet ./...
go test ./...
pip install playwright && playwright install chromium
python test/e2e.py
go run ./examples/go
```

## 约定 / Guidelines

- Go 代码只用标准库，提交前运行 `gofmt` / standard library only, run `gofmt`
- 前端是原生 ES 模块，没有构建步骤；不要放宽 CSP / plain ES modules, no build step, do not loosen the CSP
- 修改 `static/vendor/` 内的文件，需要在 `update-vendor.sh` 中可重现，并更新 `THIRD_PARTY_NOTICES.md` /
  patches to vendored files must be reproducible by the update script and listed in the notices
- 报告显示问题时请附**脱敏后**的最小样本 / attach a minimal, anonymised sample for rendering bugs
- 提交样本文件前确认你有权公开它 / only contribute files you are allowed to publish

提交的代码按 Apache-2.0 授权。Contributions are licensed under Apache-2.0.
