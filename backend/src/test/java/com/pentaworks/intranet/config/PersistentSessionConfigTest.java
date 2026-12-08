package com.pentaworks.intranet.config;

import org.junit.jupiter.api.Test;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;
import org.springframework.session.web.http.CookieSerializer.CookieValue;
import static org.junit.jupiter.api.Assertions.*;

class PersistentSessionConfigTest {
    private String cookie(boolean persistent, String id) {
        var request = new MockHttpServletRequest();
        request.setAttribute("persistentLogin", persistent);
        var response = new MockHttpServletResponse();
        var value = new CookieValue(request, response, id);
        if (id.isEmpty()) value.setCookieMaxAge(0);
        new PersistentSessionConfig().sessionCookie(true).writeCookieValue(value);
        return response.getHeader("Set-Cookie");
    }

    @Test void persistenceRequiresOptInAndNeverOverridesDeletion() {
        assertFalse(cookie(false, "id").contains("Max-Age"));
        assertTrue(cookie(true, "id").contains("Max-Age=2592000"));
        assertTrue(cookie(true, "id").contains("HttpOnly"));
        assertTrue(cookie(true, "").contains("Max-Age=0"));
    }
}
