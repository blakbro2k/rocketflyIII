package com.asg.rocketflyiii.access;

import com.asg.rocketflyiii.access.AccessStore.Profile;
import jakarta.annotation.PreDestroy;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.validation.Valid;
import jakarta.validation.constraints.Email;
import jakarta.validation.constraints.Size;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.security.SecureRandom;
import java.time.Duration;
import java.util.*;
import java.util.concurrent.*;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;

@RestController("profilePasswordController")
public class Passwords {
    private final AccessStore store;
    private final JdbcClient db;
    private final PasswordEncoder encoder;
    private final ProfileMail mail;
    private final SecureRandom random = new SecureRandom();
    private final Map<String, Integer> attempts = new HashMap<>();
    private long windowEnds;
    private final ThreadPoolExecutor delivery = new ThreadPoolExecutor(1, 1, 0, TimeUnit.SECONDS,
            new ArrayBlockingQueue<>(32), new ThreadPoolExecutor.DiscardPolicy());

    public Passwords(AccessStore store, JdbcClient db, PasswordEncoder encoder, ProfileMail mail) {
        this.store = store;
        this.db = db;
        this.encoder = encoder;
        this.mail = mail;
    }

    @PreDestroy
    void stop() {
        delivery.shutdownNow();
    }

    private synchronized boolean allow(String key, int limit) {
        long now = System.currentTimeMillis();
        if (now >= windowEnds) {
            attempts.clear();
            windowEnds = now + Duration.ofMinutes(10).toMillis();
        }
        if (attempts.size() >= 4096 && !attempts.containsKey(key)) return false;
        return attempts.merge(key, 1, Integer::sum) <= limit;
    }

    private String secret(int size) {
        byte[] bytes = new byte[size];
        random.nextBytes(bytes);
        return Base64.getUrlEncoder().withoutPadding().encodeToString(bytes);
    }

    static String digest(String token) {
        try {
            return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256")
                    .digest(token.getBytes(StandardCharsets.UTF_8)));
        } catch (NoSuchAlgorithmException ex) {
            throw new IllegalStateException(ex);
        }
    }

    public record Change(String current, String password) {}
    public record Address(String current, @Email @Size(max=254) String email) {}
    public record Request(String username) {}
    public record Reset(String token, String password) {}

    private void verify(Profile actor, String current) {
        if (!allow("verify:" + actor.username(), 15)) throw new ResponseStatusException(HttpStatus.TOO_MANY_REQUESTS);
        var login = store.loadUserByUsername(actor.username());
        if (!login.isEnabled() || current == null || current.getBytes(StandardCharsets.UTF_8).length > 72
                || !encoder.matches(current, login.getPassword()))
            throw new ResponseStatusException(HttpStatus.FORBIDDEN);
        var latest = store.profile(actor.username());
        if (!latest.equals(actor)) throw new ResponseStatusException(HttpStatus.FORBIDDEN);
    }

    private Profile target(Profile actor, String username, String current) {
        if (!actor.admin() || actor.username().equals(username)) throw new ResponseStatusException(HttpStatus.FORBIDDEN);
        verify(actor, current);
        var user = store.profile(username);
        if (user.rootAdmin() || !user.active()) throw new ResponseStatusException(HttpStatus.FORBIDDEN);
        return user;
    }

    private void replace(Profile profile, String password, long until) {
        int count = db.sql("""
                UPDATE rf_profile SET password_hash=?, change_required=?, temporary_until=?,
                credential_version=credential_version+1 WHERE username=? AND credential_version=? AND active=true
                """).params(store.hash(password), until > 0, until, profile.username(), profile.version()).update();
        if (count != 1) throw AccessStore.bad("Credentials have changed.");
        db.sql("DELETE FROM rf_recovery WHERE username=?").param(profile.username()).update();
    }

    @PostMapping("/api/me/password")
    @Transactional
    public void change(@RequestAttribute Profile profile, @RequestBody Change input, HttpServletRequest request) {
        verify(profile, input.current());
        if (input.current().equals(input.password())) throw AccessStore.bad("Choose a different password.");
        replace(profile, input.password(), 0);
        request.getSession().invalidate();
    }

    @PostMapping("/api/admin/profiles/{name}/password")
    @Transactional
    public void set(@RequestAttribute Profile profile, @PathVariable String name, @RequestBody Change input) {
        replace(target(profile, name, input.current()), input.password(), 0);
    }

    @PostMapping("/api/admin/profiles/{name}/temporary")
    @Transactional
    public Map<String, String> temporary(@RequestAttribute Profile profile, @PathVariable String name,
            @RequestBody Change input) {
        var user = target(profile, name, input.current());
        String password = secret(18);
        replace(user, password, System.currentTimeMillis() + Duration.ofMinutes(30).toMillis());
        return Map.of("password", password);
    }

    @PostMapping("/api/admin/profiles/{name}/email")
    @Transactional
    public void address(@RequestAttribute Profile profile, @PathVariable String name,
            @Valid @RequestBody Address input) {
        var user = target(profile, name, input.current());
        if (input.email() == null || input.email().matches("(?s).*[\\r\\n,;<>].*")) throw AccessStore.bad("Invalid email.");
        if (db.sql("""
                UPDATE rf_profile SET recovery_email=NULLIF(?, ''), credential_version=credential_version+1
                WHERE username=? AND credential_version=?
                """).params(input.email(), name, user.version()).update() != 1) throw AccessStore.bad("Profile changed.");
    }

    @PostMapping("/api/recovery/request")
    public void request(@RequestBody Request input, HttpServletRequest req) {
        if (!mail.enabled()) throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE);
        if (input.username() == null || input.username().length() > 64) return;
        String name = input.username().strip().toLowerCase(Locale.ROOT);
        if (!allow("request:" + req.getRemoteAddr(), 20) || !allow("name:" + name, 3)) return;
        delivery.execute(() -> {
            try {
                issue(name);
            } catch (RuntimeException failure) {
                System.getLogger(Passwords.class.getName()).log(System.Logger.Level.WARNING,
                        "Password recovery delivery failed. Check mail configuration.");
            }
        });
    }

    void issue(String name) {
        var address = db.sql("""
                SELECT recovery_email, credential_version FROM rf_profile
                WHERE username=? AND active=true AND root_admin=false AND recovery_email IS NOT NULL
                """).param(name).query((row, i) -> Map.entry(row.getString(1), row.getLong(2))).optional();
        if (address.isEmpty()) return;
        String token = secret(32);
        String hash = digest(token);
        db.sql("MERGE INTO rf_recovery(username,digest,version,expires) KEY(username) VALUES(?,?,?,?)")
                .params(name, hash, address.get().getValue(), System.currentTimeMillis() + 900000L).update();
        try {
            mail.sendReset(address.get().getKey(), token);
        } catch (RuntimeException failure) {
            db.sql("DELETE FROM rf_recovery WHERE digest=?").param(hash).update();
            throw failure;
        }
    }

    @PostMapping("/api/recovery/finish")
    @Transactional
    public void finish(@RequestBody Reset input, HttpServletRequest req) {
        if (!allow("reset:" + req.getRemoteAddr(), 20)) throw new ResponseStatusException(HttpStatus.TOO_MANY_REQUESTS);
        if (input.token() == null || input.token().length() != 43) throw AccessStore.bad("Invalid link.");
        String hash = digest(input.token());
        String name = db.sql("""
                SELECT username FROM rf_recovery WHERE digest=? AND expires>?
                """).params(hash, System.currentTimeMillis()).query(String.class).optional()
                .orElseThrow(() -> AccessStore.bad("Expired link."));
        Profile user = store.profile(name);
        if (user.rootAdmin() || db.sql("""
                DELETE FROM rf_recovery WHERE digest=? AND version=? AND expires>?
                """).params(hash, user.version(), System.currentTimeMillis()).update() != 1)
            throw AccessStore.bad("Expired link.");
        replace(user, input.password(), 0);
    }
}
