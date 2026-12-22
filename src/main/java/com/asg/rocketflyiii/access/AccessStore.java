package com.asg.rocketflyiii.access;

import java.util.*;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.security.core.userdetails.*;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

@Service
public class AccessStore implements UserDetailsService {
    public record Profile(String username, long roleId, String roleName, long version, boolean active, boolean rootAdmin, boolean changeRequired) {
        public boolean admin() {
            return roleId == 1;
        }
    }

    public record Grant(String kind, String id) {
        public static final Grant RECONCILIATION = new Grant("utility", "reconciliation");

        public static final Grant TRANSFERS = new Grant("utility", "transfers");

        boolean valid() {
            return equals(RECONCILIATION) || equals(TRANSFERS)
                    || (("account".equals(kind) || "budget".equals(kind))
                            && id != null && id.matches("[1-9][0-9]{0,18}"));
        }
    }

    public record Role(long id, String name, List<Grant> grants) {}

    public record RoleInput(String name, Set<Grant> grants) {}

    private final JdbcClient db;
    private final PasswordEncoder encoder;

    public AccessStore(JdbcClient db, PasswordEncoder encoder) {
        this.db = db;
        this.encoder = encoder;
    }

    public boolean needsSetup() {
        return db.sql("select count(*) from rf_profile").query(Long.class).single() == 0;
    }

    @Override
    public UserDetails loadUserByUsername(String name) {
        return db.sql("select * from rf_profile where username=?")
                .param(normalize(name))
                .query(
                        (r, n) ->
                                User.withUsername(r.getString("username"))
                                        .disabled(!r.getBoolean("active") || (r.getBoolean("change_required")
                                                && r.getLong("temporary_until") <= System.currentTimeMillis()))
                                        .password(r.getString("password_hash"))
                                        .authorities("version:" + r.getLong("credential_version"))
                                        .build())
                .optional()
                .orElseThrow(() -> new UsernameNotFoundException("Unknown profile"));
    }

    private static String normalize(String name) {
        return name == null ? "" : name.strip().toLowerCase(Locale.ROOT);
    }

    public List<Profile> profiles() {
        return db.sql(
                        "select p.username, p.role_id, r.name role_name, p.credential_version version, p.active, p.root_admin, p.change_required from rf_profile p join rf_role r on r.id=p.role_id order by p.username")
                .query(Profile.class)
                .list();
    }

    public Profile profile(String username) {
        return db.sql(
                        "select p.username, p.role_id, r.name role_name, p.credential_version version, p.active, p.root_admin, p.change_required from rf_profile p join rf_role r on r.id=p.role_id where p.username=?")
                .param(username)
                .query(Profile.class)
                .optional()
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND));
    }

    public List<Grant> grants(long role) {
        return db.sql(
                        "select kind, resource_id id from rf_grant where role_id=? order by kind,resource_id")
                .param(role)
                .query(Grant.class)
                .list();
    }

    @Transactional(readOnly = true)
    public List<Role> roles() {
        return db.sql("select id,name from rf_role order by name")
                .query((r, n) -> new Role(r.getLong(1), r.getString(2), grants(r.getLong(1))))
                .list();
    }

    String hash(String password) {
        return encodePassword(encoder, password);
    }

    static String encodePassword(PasswordEncoder encoder, String password) {
        if (password == null
                || password.length() < 12
                || password.getBytes(java.nio.charset.StandardCharsets.UTF_8).length > 72)
            throw bad("Use a password of at least 12 characters and at most 72 UTF-8 bytes.");
        return encoder.encode(password);
    }

    public void create(String username, String password, long role) {
        String name = normalize(username);
        if (!name.matches("[a-z0-9][a-z0-9._-]{0,63}")) throw bad("Choose a valid username.");
        db.sql("insert into rf_profile(username,password_hash,role_id) values (?,?,?)")
                .params(name, hash(password), role)
                .update();
    }

    @Transactional
    public void assign(String username, long role) {
        updateProfile(username, role, null);
    }

    @Transactional
    public void updateProfile(String username, long role, Boolean active) {
        lockAdmin();
        var user = profile(username);
        boolean enabled = active == null ? user.active() : active;
        if (user.rootAdmin() && (role != 1 || !enabled)) throw bad("Keep the original administrator active.");
        if (user.admin()
                && user.active()
                && (role != 1 || !enabled)
                && db.sql("select count(*) from rf_profile where role_id=1 and active=true")
                                .query(Long.class)
                                .single()
                        == 1) throw bad("Keep at least one System Admin.");
        db.sql("update rf_profile set role_id=?, active=?, credential_version=credential_version+? where username=?")
                .params(role, enabled, enabled == user.active() && role == user.roleId() ? 0 : 1, username)
                .update();
    }

    private void lockAdmin() {
        db.sql("select id from rf_role where id=1 for update").query(Long.class).single();
    }

    @Transactional
    public void bootstrap(String username, String password) {
        lockAdmin();
        if (!needsSetup()) throw new ResponseStatusException(HttpStatus.FORBIDDEN);
        create(username, password, 1);
        db.sql("update rf_profile set root_admin=true where username=?").param(normalize(username)).update();
    }

    @Transactional
    public void saveRole(Long id, RoleInput input) {
        if (input.name() == null
                || input.name().isBlank()
                || input.name().strip().length() > 80
                || input.grants() == null) throw bad("Enter a role name and grants.");
        String name = input.name().strip();
        if (id == null) {
            db.sql("insert into rf_role(name) values (?)").param(name).update();
            id =
                    db.sql("select id from rf_role where name=?")
                            .param(name)
                            .query(Long.class)
                            .single();
        } else {
            if (id == 1
                    || db.sql("update rf_role set name=? where id=?").params(name, id).update()
                            != 1) throw bad("Choose a custom role.");
            db.sql("delete from rf_grant where role_id=?").param(id).update();
        }
        for (var grant : input.grants()) {
            if (grant == null || !grant.valid()) throw bad("Invalid resource grant.");
            db.sql("insert into rf_grant values (?,?,?)")
                    .params(id, grant.kind(), grant.id())
                    .update();
        }
    }

    public void deleteRole(long id) {
        if (id == 1) throw bad("The System Admin role is built in.");
        db.sql("delete from rf_role where id=?").param(id).update();
    }

    static ResponseStatusException bad(String message) {
        return new ResponseStatusException(HttpStatus.BAD_REQUEST, message);
    }
}
