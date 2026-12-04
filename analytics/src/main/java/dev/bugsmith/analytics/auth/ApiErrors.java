package dev.bugsmith.analytics.auth;

import java.util.Map;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.RestControllerAdvice;

/** Turns {@link AuthException} into {"error": "<code>"} with its HTTP status, for every controller. */
@RestControllerAdvice
public class ApiErrors {
    @ExceptionHandler(AuthException.class)
    public ResponseEntity<Map<String, String>> failed(AuthException e) {
        return ResponseEntity.status(e.status()).body(Map.of("error", e.code()));
    }
}
