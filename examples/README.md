# 接入示例

## Go（已运行验证）

    go run ./examples/go

## Spring Boot 3（尚未编译验证）

    mvn -f spring-boot-starter/pom.xml install     # 执行一次，装到本地仓库
    cd examples/springboot-demo && mvn spring-boot:run

两者都打开 http://127.0.0.1:8080

## 接到你自己的 Spring Boot 项目

1. 加依赖 io.preview:preview-spring-boot-starter:1.0.0
2. 实现 PreviewSource（取文件并校验权限）：

```java
@Bean
PreviewSource previewSource() {
    return (file, request) -> canRead(request, file) ? loadResource(file) : null;
}
```

3. 页面引入 `/preview/embed.js`，调用 `openPreview('文件名')`

项目配置了 context-path 时，脚本地址要带上它。使用 Spring Security 时需把 X-Frame-Options 设为 sameOrigin。
团队使用时把 starter 发布到私有 Maven 仓库（mvn deploy），各项目就只需要加依赖。
