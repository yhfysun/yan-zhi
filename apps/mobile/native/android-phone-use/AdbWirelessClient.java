package com.yanzhi.mobile.phoneuse;

import java.io.ByteArrayOutputStream;
import java.io.DataInputStream;
import java.io.IOException;
import java.io.OutputStream;
import java.net.InetSocketAddress;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import java.security.MessageDigest;
import java.security.cert.CertificateException;
import java.security.cert.X509Certificate;
import java.util.Arrays;

import javax.net.ssl.KeyManagerFactory;
import javax.net.ssl.SSLContext;
import javax.net.ssl.SSLSocket;
import javax.net.ssl.TrustManager;
import javax.net.ssl.X509TrustManager;

/**
 * Minimal ADB transport used only to verify a paired shell identity.
 *
 * The model never receives this API and no arbitrary command is accepted here.
 */
final class AdbWirelessClient {
    private static final int A_CNXN = 0x4e584e43;
    private static final int A_AUTH = 0x48545541;
    private static final int A_STLS = 0x534c5453;
    private static final int A_OPEN = 0x4e45504f;
    private static final int A_OKAY = 0x59414b4f;
    private static final int A_CLSE = 0x45534c43;
    private static final int A_WRTE = 0x45545257;
    private static final int ADB_VERSION = 0x01000001;
    private static final int MAX_PAYLOAD = 1024 * 1024;

    static final class Result {
        final String shellUid;
        final String shellOutput;

        Result(String shellUid, String shellOutput) {
            this.shellUid = shellUid;
            this.shellOutput = shellOutput;
        }
    }

    private AdbWirelessClient() {}

    static Result verifyShell(String host, int port, AdbIdentity identity, String expectedPublicKeySha256) throws Exception {
        String output = runShell(host, port, identity, expectedPublicKeySha256, "id -u");
        String uid = output.trim();
        if (!uid.equals("2000") && !uid.equals("0")) {
            throw new IllegalStateException("ADB shell UID is not shell/root: " + uid);
        }
        return new Result(uid, output.trim());
    }

    static String runShell(
        String host,
        int port,
        AdbIdentity identity,
        String expectedPublicKeySha256,
        String command
    ) throws Exception {
        byte[] data = runShellBytes(host, port, identity, expectedPublicKeySha256, command, 16 * 1024);
        return new String(data, StandardCharsets.UTF_8);
    }

    /** 二进制安全版本：screencap -p 这类大输出（最多 maxBytes 字节，原始字节流） */
    static byte[] runShellBytes(
        String host,
        int port,
        AdbIdentity identity,
        String expectedPublicKeySha256,
        String command,
        int maxBytes
    ) throws Exception {
        if (expectedPublicKeySha256 == null || expectedPublicKeySha256.trim().isEmpty()) {
            throw new IllegalStateException("missing paired TLS public-key pin");
        }
        if (command == null || command.isEmpty() || command.length() > 512 * 1024) {
            throw new IllegalArgumentException("invalid internal ADB shell command");
        }
        Socket plain = new Socket();
        SSLSocket secure = null;
        try {
            plain.connect(new InetSocketAddress(host, port), 12_000);
            plain.setSoTimeout(20_000);
            plain.setTcpNoDelay(true);

            DataInputStream in = new DataInputStream(plain.getInputStream());
            OutputStream out = plain.getOutputStream();
            sendPacket(out, A_CNXN, ADB_VERSION, MAX_PAYLOAD, "host::\0".getBytes(StandardCharsets.US_ASCII));
            AdbPacket response = readPacket(in);
            if (response.command != A_STLS) {
                if (response.command == A_CNXN) {
                    throw new IllegalStateException("ADB wireless endpoint did not require TLS");
                }
                throw new IllegalStateException("ADB wireless endpoint rejected TLS upgrade");
            }

            secure = createPinnedTlsSocket(plain, host, port, identity, expectedPublicKeySha256);
            DataInputStream secureIn = new DataInputStream(secure.getInputStream());
            OutputStream secureOut = secure.getOutputStream();
            sendPacket(
                secureOut,
                A_CNXN,
                ADB_VERSION,
                MAX_PAYLOAD,
                "host::features=shell_v2,cmd,stat_v2,ls_v2\0".getBytes(StandardCharsets.US_ASCII));

            boolean connected = false;
            for (int i = 0; i < 6; i++) {
                AdbPacket packet = readPacket(secureIn);
                if (packet.command == A_CNXN) {
                    connected = true;
                    break;
                }
                if (packet.command == A_AUTH) {
                    throw new IllegalStateException("paired ADB key was not authorized");
                }
            }
            if (!connected) throw new IllegalStateException("ADB device did not complete TLS connection");

            return runFixedShell(secureIn, secureOut, command, maxBytes);
        } finally {
            if (secure != null) {
                try {
                    secure.close();
                } catch (Exception ignored) {
                    // Best-effort cleanup.
                }
            } else {
                try {
                    plain.close();
                } catch (Exception ignored) {
                    // Best-effort cleanup.
                }
            }
        }
    }

    private static SSLSocket createPinnedTlsSocket(
        Socket plain,
        String host,
        int port,
        AdbIdentity identity,
        String expectedPublicKeySha256
    ) throws Exception {
        char[] keyPassword = new char[24];
        Arrays.fill(keyPassword, '\0');
        KeyStore keyStore = KeyStore.getInstance("PKCS12");
        keyStore.load(null, null);
        keyStore.setKeyEntry(
            "yanzhi-adb",
            identity.privateKey,
            keyPassword,
            new java.security.cert.Certificate[] { identity.certificate });
        KeyManagerFactory keyManagers = KeyManagerFactory.getInstance(KeyManagerFactory.getDefaultAlgorithm());
        keyManagers.init(keyStore, keyPassword);
        Arrays.fill(keyPassword, '\0');

        TrustManager[] trustManagers = new TrustManager[] { new PinnedTrustManager(expectedPublicKeySha256) };
        SSLContext context = SSLContext.getInstance("TLSv1.3");
        context.init(keyManagers.getKeyManagers(), trustManagers, null);
        SSLSocket socket = (SSLSocket) context.getSocketFactory().createSocket(plain, host, port, true);
        socket.setUseClientMode(true);
        socket.setEnabledProtocols(new String[] { "TLSv1.3" });
        socket.setSoTimeout(20_000);
        socket.startHandshake();
        return socket;
    }

    private static byte[] runFixedShell(DataInputStream in, OutputStream out, String command, int maxBytes) throws Exception {
        int localId = 1;
        byte[] service = ("shell:" + command + "\0").getBytes(StandardCharsets.US_ASCII);
        sendPacket(out, A_OPEN, localId, 0, service);

        boolean opened = false;
        ByteArrayOutputStream output = new ByteArrayOutputStream();
        for (int i = 0; i < 80; i++) {
            AdbPacket packet = readPacket(in);
            if (packet.command == A_OKAY && packet.arg1 == localId) {
                opened = true;
                continue;
            }
            if (packet.command == A_WRTE && packet.arg1 == localId) {
                if (!opened) throw new IllegalStateException("ADB stream wrote before opening");
                output.write(packet.payload);
                sendPacket(out, A_OKAY, packet.arg0, localId, new byte[0]);
                continue;
            }
            if (packet.command == A_CLSE && packet.arg1 == localId) {
                sendPacket(out, A_CLSE, packet.arg0, localId, new byte[0]);
                if (output.size() > maxBytes) throw new IllegalStateException("ADB shell output is too large");
                return output.toByteArray();
            }
            if (packet.command == A_AUTH) {
                throw new IllegalStateException("paired ADB key was not authorized");
            }
        }
        throw new IllegalStateException("ADB shell verification timed out");
    }

    private static void sendPacket(
        OutputStream out,
        int command,
        int arg0,
        int arg1,
        byte[] payload
    ) throws IOException {
        if (payload.length > MAX_PAYLOAD) throw new IllegalArgumentException("ADB payload is too large");
        int checksum = 0;
        for (byte value : payload) checksum += value & 0xff;
        writeLittleInt(out, command);
        writeLittleInt(out, arg0);
        writeLittleInt(out, arg1);
        writeLittleInt(out, payload.length);
        writeLittleInt(out, checksum);
        writeLittleInt(out, command ^ 0xffffffff);
        out.write(payload);
        out.flush();
    }

    private static AdbPacket readPacket(DataInputStream in) throws IOException {
        int command = readLittleInt(in);
        int arg0 = readLittleInt(in);
        int arg1 = readLittleInt(in);
        int length = readLittleInt(in);
        int checksum = readLittleInt(in);
        int magic = readLittleInt(in);
        if ((command ^ 0xffffffff) != magic) throw new IOException("bad ADB packet magic");
        if (length < 0 || length > MAX_PAYLOAD) throw new IOException("bad ADB packet length");
        byte[] payload = new byte[length];
        in.readFully(payload);
        int actual = 0;
        for (byte value : payload) actual += value & 0xff;
        if (length > 0 && actual != checksum) throw new IOException("bad ADB packet checksum");
        return new AdbPacket(command, arg0, arg1, payload);
    }

    private static void writeLittleInt(OutputStream out, int value) throws IOException {
        out.write(value & 0xff);
        out.write((value >>> 8) & 0xff);
        out.write((value >>> 16) & 0xff);
        out.write((value >>> 24) & 0xff);
    }

    private static int readLittleInt(DataInputStream in) throws IOException {
        return (in.readUnsignedByte())
            | (in.readUnsignedByte() << 8)
            | (in.readUnsignedByte() << 16)
            | (in.readUnsignedByte() << 24);
    }

    private static final class AdbPacket {
        final int command;
        final int arg0;
        final int arg1;
        final byte[] payload;

        AdbPacket(int command, int arg0, int arg1, byte[] payload) {
            this.command = command;
            this.arg0 = arg0;
            this.arg1 = arg1;
            this.payload = payload;
        }
    }

    private static final class PinnedTrustManager implements X509TrustManager {
        private final String expectedSha256;

        PinnedTrustManager(String expectedSha256) {
            this.expectedSha256 = expectedSha256.toLowerCase();
        }

        @Override
        public void checkClientTrusted(X509Certificate[] chain, String authType) {
            throw new UnsupportedOperationException();
        }

        @Override
        public void checkServerTrusted(X509Certificate[] chain, String authType) throws CertificateException {
            if (chain == null || chain.length == 0) throw new CertificateException("empty ADB TLS certificate");
            try {
                byte[] digest = MessageDigest.getInstance("SHA-256").digest(chain[0].getPublicKey().getEncoded());
                StringBuilder actual = new StringBuilder(digest.length * 2);
                for (byte value : digest) actual.append(String.format("%02x", value & 0xff));
                if (!expectedSha256.equals(actual.toString())) {
                    throw new CertificateException("ADB TLS public key does not match pairing");
                }
            } catch (CertificateException error) {
                throw error;
            } catch (Exception error) {
                throw new CertificateException("cannot verify ADB TLS certificate", error);
            }
        }

        @Override
        public X509Certificate[] getAcceptedIssuers() {
            return new X509Certificate[0];
        }
    }
}
