# 安全说明 / Security Policy

## 报告漏洞 / Reporting a vulnerability

请不要在公开 issue 中描述漏洞细节。请使用 GitHub 仓库的 **Security → Report a vulnerability**（私密报告）。
维护者需要先在仓库设置中开启 “Private vulnerability reporting”。

Please do not open a public issue. Use GitHub private vulnerability reporting
(**Security → Report a vulnerability**). Include the version, steps to reproduce and a minimal sample file
with no sensitive content.

## 安全边界 / Scope

组件会做的 / The component does:

- 默认拒绝文件访问，需设置 `Authorize`、`Secret` 或 `Public` / deny file access by default
- 原始文件一律作为二进制附件返回 / serve raw files as binary attachments
- 通过 CSP 阻止文档内容执行脚本 / block document-supplied scripts with CSP

组件不做的 / It does not:

- 防止有预览权限的人取得原文件（隐藏下载、打印按钮只是界面设置）/
  stop a permitted viewer from obtaining the original file
- 扫描病毒或清洗文件 / scan or sanitise files
- 限制单个访问者的请求频率 / rate-limit clients

解析发生在浏览器中，依赖的第三方渲染库可能有漏洞，请关注上游更新。
Parsing happens in the browser with third-party libraries; keep them up to date.
