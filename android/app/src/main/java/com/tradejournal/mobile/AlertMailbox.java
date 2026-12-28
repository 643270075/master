package com.tradejournal.mobile;

import java.util.Locale;
import java.util.Properties;
import javax.mail.Message;
import javax.mail.Session;
import javax.mail.Transport;
import javax.mail.internet.InternetAddress;
import javax.mail.internet.MimeMessage;

// Send only to the authenticated user's own address, over implicit TLS.
final class AlertMailbox {
    final String address;
    final String host;
    final String password;

    AlertMailbox(String address, String password) {
        this.address = address.trim().toLowerCase(Locale.ROOT);
        this.password = password.trim();
        if (!this.address.matches("[a-z0-9._+-]{1,64}@[a-z0-9.]+") || this.password.isEmpty()) {
            throw new IllegalArgumentException();
        }
        switch (this.address.substring(this.address.indexOf('@') + 1)) {
            case "qq.com": host = "smtp.qq.com"; break;
            case "163.com": host = "smtp.163.com"; break;
            case "gmail.com": host = "smtp.gmail.com"; break;
            default: throw new IllegalArgumentException();
        }
    }

    Session session() {
        Properties options = new Properties();
        options.setProperty("mail.smtp.host", host);
        options.setProperty("mail.smtp.port", "465");
        options.setProperty("mail.smtp.localhost", "localhost");
        options.setProperty("mail.smtp.auth", "true");
        options.setProperty("mail.smtp.ssl.enable", "true");
        options.setProperty("mail.smtp.ssl.checkserveridentity", "true");
        options.setProperty("mail.smtp.connectiontimeout", "7000");
        options.setProperty("mail.smtp.timeout", "7000");
        options.setProperty("mail.smtp.writetimeout", "7000");
        options.setProperty("mail.smtp.quitwait", "false");
        return Session.getInstance(options);
    }

    MimeMessage message(Session session, String title, String body) throws Exception {
        MimeMessage message = new MimeMessage(session);
        InternetAddress self = new InternetAddress(address, true);
        message.setFrom(self);
        message.setRecipient(Message.RecipientType.TO, self);
        message.setSubject("时醒 · " + title, "UTF-8");
        message.setText(body, "UTF-8");
        message.saveChanges();
        return message;
    }

    void send(String title, String body) throws Exception {
        Session session = session();
        MimeMessage message = message(session, title, body);
        Transport transport = session.getTransport("smtp");
        try {
            transport.connect(host, 465, address, password);
            transport.sendMessage(message, message.getAllRecipients());
        } finally {
            try { transport.close(); } catch (Exception ignored) {}
        }
    }
}
