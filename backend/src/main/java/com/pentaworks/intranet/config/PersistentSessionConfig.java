package com.pentaworks.intranet.config;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.session.web.http.DefaultCookieSerializer;

@Configuration
public class PersistentSessionConfig {
    public static final int DAY = 86400;
    public static final int MONTH = 30 * DAY;

    @Bean DefaultCookieSerializer sessionCookie(@Value("${server.servlet.session.cookie.secure:false}") boolean secure){
        var cookie=new DefaultCookieSerializer() {
            @Override public void writeCookieValue(CookieValue value) {
                if (!value.getCookieValue().isEmpty() && Boolean.TRUE.equals(value.getRequest().getAttribute("persistentLogin"))) {
                    value.setCookieMaxAge(MONTH);
                }
                super.writeCookieValue(value);
            }
        };
        cookie.setCookieName("PENTA_SESSION");cookie.setCookiePath("/");cookie.setUseHttpOnlyCookie(true);cookie.setUseSecureCookie(secure);cookie.setSameSite("Lax");return cookie;
    }
}
