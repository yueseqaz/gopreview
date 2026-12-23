package io.preview;

import jakarta.servlet.http.HttpServletRequest;
import org.springframework.core.io.Resource;

/**
 * 提供待预览的文件。声明一个该类型的 Bean 即可对接 OSS、MinIO、数据库等，
 * 权限校验也写在这里。返回 null 表示文件不存在或无权访问。
 */
public interface PreviewSource {
    Resource load(String file, HttpServletRequest request) throws Exception;
}
