package com.asg.rocketflyiii.access;

import java.net.URI;
import org.springframework.core.env.Environment;
import org.springframework.mail.SimpleMailMessage;
import org.springframework.mail.javamail.JavaMailSenderImpl;
import org.springframework.stereotype.Service;

@Service
public class ProfileMail {
    private final JavaMailSenderImpl sender = new JavaMailSenderImpl();
    private final String from;
    private final String base;

    public ProfileMail(Environment env) {
        from = env.getProperty("RF_MAIL_FROM", "");
        base = env.getProperty("RF_PUBLIC_URL", "").replaceAll("/+$", "");
        sender.setHost(env.getProperty("RF_MAIL_HOST", ""));
        if (!enabled()) return;
        URI uri = URI.create(base);
        if (!"https".equals(uri.getScheme()) || uri.getHost() == null || uri.getUserInfo() != null
                || uri.getFragment() != null || uri.getQuery() != null)
            throw new IllegalArgumentException("RF_PUBLIC_URL requires an HTTPS address.");
        sender.setPort(env.getProperty("RF_MAIL_PORT", Integer.class, 587));
        var props = sender.getJavaMailProperties();
        String user = env.getProperty("RF_MAIL_USER", "");
        if (!user.isBlank()) {
            sender.setUsername(user);
            sender.setPassword(env.getProperty("RF_MAIL_PASSWORD"));
            props.setProperty("mail.smtp.auth", "true");
        }
        props.setProperty("mail.smtp.starttls.enable", "true");
        props.setProperty("mail.smtp.starttls.required", "true");
        props.setProperty("mail.smtp.ssl.checkserveridentity", "true");
        for (String name : new String[]{"timeout", "connectiontimeout", "writetimeout"})
            props.setProperty("mail.smtp." + name, "5000");
    }

    public boolean enabled() {
        return !from.isBlank() && !base.isBlank() && !sender.getHost().isBlank();
    }

    public void sendReset(String address, String token) {
        var message = new SimpleMailMessage();
        message.setFrom(from);
        message.setTo(address);
        message.setSubject("Reset your Rocketfly III password");
        message.setText("Choose a new password within 15 minutes:\n" + base + "/recover.html#" + token
                + "\n\nIf you didn't request this, ignore this email.");
        sender.send(message);
    }
}
