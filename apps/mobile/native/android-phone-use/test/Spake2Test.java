package com.yanzhi.mobile.phoneuse;

import org.junit.Assert;
import org.junit.Test;

import java.nio.charset.StandardCharsets;
import java.security.SecureRandom;

public class Spake2Test {
    @Test
    public void clientAndServerDeriveSameKey() throws Exception {
        SecureRandom random = new SecureRandom();
        byte[] password = "123456-adb-exported-key-material".getBytes(StandardCharsets.UTF_8);
        for (int i = 0; i < 10; i++) {
            Spake2 client = Spake2.client(password, random);
            Spake2 server = Spake2.server(password, random);
            byte[] clientKey = client.process(server.message());
            byte[] serverKey = server.process(client.message());
            Assert.assertArrayEquals(clientKey, serverKey);
        }
    }

    @Test
    public void basePointUsesEd25519Encoding() {
        byte[] expected = new byte[32];
        expected[0] = 0x58;
        for (int i = 1; i < expected.length; i++) expected[i] = 0x66;
        Assert.assertArrayEquals(expected, Spake2.scalarBaseForTest(new byte[] { 1 }));
    }
}
