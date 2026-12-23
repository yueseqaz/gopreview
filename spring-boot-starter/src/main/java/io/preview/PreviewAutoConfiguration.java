package io.preview;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;

import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.autoconfigure.AutoConfiguration;
import org.springframework.boot.autoconfigure.condition.ConditionalOnMissingBean;
import org.springframework.boot.web.server.MimeMappings;
import org.springframework.boot.web.server.WebServerFactoryCustomizer;
import org.springframework.boot.web.servlet.FilterRegistrationBean;
import org.springframework.boot.web.servlet.server.ConfigurableServletWebServerFactory;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Import;
import org.springframework.core.io.FileSystemResource;
import org.springframework.web.filter.OncePerRequestFilter;

@AutoConfiguration
@Import(PreviewController.class)
public class PreviewAutoConfiguration {

    /**
     * 默认实现：读取 preview.dir 目录。它不做用户权限校验，
     * 所以必须显式设置 preview.public=true 才放行；业务系统请自己实现 PreviewSource。
     */
    @Bean
    @ConditionalOnMissingBean
    PreviewSource previewSource(@Value("${preview.dir:./files}") String dir,
                                @Value("${preview.public:false}") boolean open) {
        Path root = Path.of(dir).toAbsolutePath().normalize();
        return (file, request) -> {
            if (!open) {
                return null;
            }
            Path path = root.resolve(file).normalize();
            // toRealPath 用于拦截指向目录之外的软链接
            if (!path.startsWith(root) || !Files.isRegularFile(path)
                    || !path.toRealPath().startsWith(root.toRealPath())) {
                return null;
            }
            return new FileSystemResource(path);
        };
    }

    @Bean
    FilterRegistrationBean<OncePerRequestFilter> previewSecurityHeaders() {
        OncePerRequestFilter filter = new OncePerRequestFilter() {
            @Override
            protected void doFilterInternal(HttpServletRequest request, HttpServletResponse response,
                                            FilterChain chain) throws ServletException, IOException {
                response.setHeader("Content-Security-Policy",
                        "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self' blob:; "
                        + "style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; "
                        + "font-src 'self' data: blob:; media-src data: blob:; "
                        + "connect-src 'self' data: blob:; base-uri 'none'; form-action 'none'; "
                        + "frame-ancestors 'self'");
                chain.doFilter(request, response);
            }
        };
        FilterRegistrationBean<OncePerRequestFilter> bean = new FilterRegistrationBean<>(filter);
        bean.addUrlPatterns("/preview/*");
        return bean;
    }

    /** 模块脚本和 wasm 需要正确的 Content-Type。 */
    @Bean
    WebServerFactoryCustomizer<ConfigurableServletWebServerFactory> previewMimeTypes() {
        return factory -> {
            MimeMappings mappings = new MimeMappings(MimeMappings.DEFAULT);
            mappings.remove("mjs");
            mappings.add("mjs", "text/javascript");
            mappings.remove("wasm");
            mappings.add("wasm", "application/wasm");
            factory.setMimeMappings(mappings);
        };
    }
}
