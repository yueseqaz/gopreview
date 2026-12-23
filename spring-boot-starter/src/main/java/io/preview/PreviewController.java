package io.preview;

import jakarta.servlet.http.HttpServletRequest;
import org.springframework.core.io.Resource;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.stereotype.Controller;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.server.ResponseStatusException;

@Controller
public class PreviewController {

    private final PreviewSource source;

    public PreviewController(PreviewSource source) {
        this.source = source;
    }

    @GetMapping("/preview/")
    public String page() {
        return "forward:/preview/index.html";
    }

    @GetMapping("/preview/raw")
    public ResponseEntity<Resource> raw(@RequestParam("file") String file,
                                        HttpServletRequest request) throws Exception {
        Resource resource = source.load(file, request);
        if (resource == null || !resource.exists()) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND);
        }
        return ResponseEntity.ok()
                .contentType(MediaType.APPLICATION_OCTET_STREAM)
                .header(HttpHeaders.CONTENT_DISPOSITION, "attachment")
                .header("X-Content-Type-Options", "nosniff")
                .header(HttpHeaders.CACHE_CONTROL, "private, no-cache")
                .body(resource);
    }
}
