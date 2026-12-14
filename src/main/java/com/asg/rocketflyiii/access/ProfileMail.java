package com.asg.rocketflyiii.access;

import jakarta.annotation.PreDestroy;
import jakarta.mail.MessagingException;
import jakarta.mail.internet.InternetAddress;
import java.net.URI;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.TimeUnit;
import org.springframework.core.env.Environment;
import org.springframework.mail.SimpleMailMessage;
import org.springframework.mail.javamail.JavaMailSenderImpl;
import org.springframework.stereotype.Service;

@Service
public class ProfileMail {
    private final JavaMailSenderImpl sender = new JavaMailSenderImpl();
    private final ScheduledExecutorService checks = Executors.newSingleThreadScheduledExecutor();
    private volatile boolean available;
    private final String from;
    private final String base;

    public ProfileMail(Environment env) {
        from = env.getProperty("RF_MAIL_FROM", "");
        base = env.getProperty("RF_PUBLIC_URL", "").replaceAll("/+$", "");
        sender.setHost(env.getProperty("RF_MAIL_HOST", ""));
        if (from.isBlank() || base.isBlank() || sender.getHost().isBlank()) return;
        try {
            configure(env);
            checks.scheduleWithFixedDelay(this::checkConnection, 0, 5, TimeUnit.MINUTES);
        } catch (MessagingException | IllegalArgumentException ex) {
            System.getLogger(ProfileMail.class.getName()).log(System.Logger.Level.WARNING,
                    "Invalid SMTP or public URL settings. Email recovery is disabled.");
        }
    }

    private void configure(Environment env) throws MessagingException {
        new InternetAddress(from, true).validate();
        URI uri = URI.create(base);
        if (!"https".equals(uri.getScheme()) || uri.getHost() == null || uri.getUserInfo() != null
                || uri.getFragment() != null || uri.getQuery() != null)
            throw new IllegalArgumentException("RF_PUBLIC_URL requires an HTTPS address.");
        int port = Integer.parseInt(env.getProperty("RF_MAIL_PORT", "587"));
        if (port < 1 || port > 65535) throw new IllegalArgumentException("Invalid SMTP port");
        sender.setPort(port);
        var props = sender.getJavaMailProperties();
        String user = env.getProperty("RF_MAIL_USER", "");
        String password = env.getProperty("RF_MAIL_PASSWORD", "");
        if (user.isBlank() != password.isBlank()) throw new IllegalArgumentException("Incomplete SMTP credentials");
        if (!user.isBlank()) {
            sender.setUsername(user);
            sender.setPassword(password);
            props.setProperty("mail.smtp.auth", "true");
        }
        props.setProperty("mail.smtp.starttls.enable", "true");
        props.setProperty("mail.smtp.starttls.required", "true");
        props.setProperty("mail.smtp.ssl.checkserveridentity", "true");
        for (String name : new String[]{"timeout", "connectiontimeout", "writetimeout"})
            props.setProperty("mail.smtp." + name, "5000");
    }

    public boolean enabled() {
        return available;
    }

    private void checkConnection() {
        try {
            sender.testConnection();
            available = true;
        } catch (MessagingException | RuntimeException ex) {
            available = false;
            System.getLogger(ProfileMail.class.getName()).log(System.Logger.Level.WARNING,
                    "SMTP connection check failed. Email recovery is disabled until the next successful check.");
        }
    }

    @PreDestroy
    void stopChecks() {
        checks.shutdownNow();
    }

    public void sendReset(String address, String token) {
        var message = new SimpleMailMessage();
        message.setFrom(from);
        message.setTo(address);
        message.setSubject("Reset your Rocketfly III password");
        message.setText("Choose a new password within 15 minutes:\n" + base + "/recover.html#" + token
                + "\n\nIf you didn't request this, ignore this email.");
        try {
            sender.send(message);
        } catch (org.springframework.mail.MailException error) {
            available = false;
            throw error;
        }
    }
}
