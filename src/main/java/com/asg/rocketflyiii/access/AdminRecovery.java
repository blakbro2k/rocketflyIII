package com.asg.rocketflyiii.access;

import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.SQLException;
import java.util.Arrays;
import java.util.Locale;

/** Offline Docker command. H2 locks the file while the server is running. */
public final class AdminRecovery {
    private AdminRecovery() {}

    private static Connection open(String dir) throws SQLException {
        String url = "jdbc:h2:file:" + dir + "/profiles;IFEXISTS=TRUE";
        try {
            return DriverManager.getConnection(url, "sa", "");
        } catch (SQLException error) {
            // Spring Boot installations using an explicit file URL may have a blank H2 username.
            if (!"28000".equals(error.getSQLState())) throw error;
            return DriverManager.getConnection(url, "", "");
        }
    }

    public static void run(String username) {
        var console = System.console();
        if (console == null) throw new IllegalStateException("Run reset-admin in an interactive terminal.");
        char[] first = console.readPassword("New administrator password: ");
        char[] second = console.readPassword("Confirm password: ");
        try {
            if (first == null || !Arrays.equals(first, second)) throw new IllegalArgumentException("Passwords must match.");
            String hash = AccessStore.encodePassword(WebAccess.passwords(), new String(first));
            String dir = System.getenv().getOrDefault("ROCKETFLY_DATA_DIR", "./rocketfly-data");
            try (var db = open(dir);
                    var query = db.prepareStatement("""
                        UPDATE rf_profile SET password_hash=?, credential_version=credential_version+1,
                        change_required=false, temporary_until=0 WHERE username=? AND role_id=1 AND active=true
                        """)) {
                query.setString(1, hash);
                query.setString(2, username.strip().toLowerCase(Locale.ROOT));
                if (query.executeUpdate() != 1) throw new IllegalArgumentException("Choose an active administrator.");
                console.printf("Password updated.%n");
            }
        } catch (java.sql.SQLException error) {
            throw new IllegalStateException("Check that Rocketfly III is stopped and the profiles volume is mounted.", error);
        } finally {
            if (first != null) Arrays.fill(first, ' ');
            if (second != null) Arrays.fill(second, ' ');
        }
    }
}
