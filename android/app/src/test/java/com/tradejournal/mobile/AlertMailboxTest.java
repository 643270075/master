package com.tradejournal.mobile;

import org.junit.Test;
import static org.junit.Assert.*;
import javax.mail.Session;
import javax.mail.internet.MimeMessage;
import java.io.ByteArrayOutputStream;

public class AlertMailboxTest {
    @Test
    public void onlySendsToSelfWithTlsAndDoesNotIncludeTheCode() throws Exception {
        for (String domain : new String[]{"qq.com", "163.com", "gmail.com"}) {
            AlertMailbox mail = new AlertMailbox("test@" + domain, "fake-code");
            Session session = mail.session();
            assertEquals("smtp." + domain, session.getProperty("mail.smtp.host"));
            assertEquals("true", session.getProperty("mail.smtp.ssl.enable"));
            assertEquals("true", session.getProperty("mail.smtp.ssl.checkserveridentity"));
            assertNotNull(session.getTransport("smtp"));
            MimeMessage msg = mail.message(session, "快速上涨", "连续 3 根阳线");
            assertEquals("时醒 · 快速上涨", msg.getSubject());
            assertEquals(1, msg.getAllRecipients().length);
            assertEquals(mail.address, msg.getAllRecipients()[0].toString());
            assertEquals(msg.getFrom()[0], msg.getAllRecipients()[0]);
            ByteArrayOutputStream bytes = new ByteArrayOutputStream();
            msg.writeTo(bytes);
            assertFalse(bytes.toString("UTF-8").contains(mail.password));
        }
    }

    @Test
    public void rejectsUnknownHostOrExtraRecipients() {
        for (String input : new String[]{"a@qq.com.other", "a@qq.com,b@qq.com", "a@qq.com\r\nBcc:b@qq.com"}) {
            assertThrows(IllegalArgumentException.class, () -> new AlertMailbox(input, "fake-code"));
        }
    }
}
