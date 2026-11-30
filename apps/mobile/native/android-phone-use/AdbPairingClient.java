package com.yanzhi.mobile.phoneuse;

import org.bouncycastle.crypto.params.AsymmetricKeyParameter;
import org.bouncycastle.crypto.util.PrivateKeyFactory;
import org.bouncycastle.tls.Certificate;
import org.bouncycastle.tls.CertificateRequest;
import org.bouncycastle.tls.CipherSuite;
import org.bouncycastle.tls.DefaultTlsClient;
import org.bouncycastle.tls.ProtocolVersion;
import org.bouncycastle.tls.SignatureAndHashAlgorithm;
import org.bouncycastle.tls.TlsAuthentication;
import org.bouncycastle.tls.TlsClientProtocol;
import org.bouncycastle.tls.TlsCredentials;
import org.bouncycastle.tls.TlsServerCertificate;
import org.bouncycastle.tls.crypto.TlsCryptoParameters;
import org.bouncycastle.tls.crypto.TlsCertificate;
import org.bouncycastle.tls.crypto.impl.bc.BcDefaultTlsCredentialedSigner;
import org.bouncycastle.tls.crypto.impl.bc.BcTlsCrypto;

import java.io.DataInputStream;
import java.io.EOFException;
import java.io.OutputStream;
import java.net.InetSocketAddress;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.util.Arrays;

import javax.crypto.Cipher;
import javax.crypto.Mac;
import javax.crypto.spec.GCMParameterSpec;
import javax.crypto.spec.SecretKeySpec;

/**
 * Direct Android 11+ ADB pairing client.
 *
 * This speaks the public pairing protocol against the device's own adbd. It
 * intentionally has no arbitrary command surface; callers can only exchange
 * paired identity metadata.
 */
final class AdbPairingClient {
    static final int PEER_INFO_SIZE = 8192;
    private static final byte VERSION = 1;
    private static final byte TYPE_SPAKE2 = 1;
    private static final byte TYPE_PEER_INFO = 2;
    private static final int EXPORTER_SIZE = 64;

    static final class Result {
        final String deviceGuid;
        final String publicKeySha256;

        Result(String deviceGuid, String publicKeySha256) {
            this.deviceGuid = deviceGuid == null ? "" : deviceGuid;
            this.publicKeySha256 = publicKeySha256 == null ? "" : publicKeySha256;
        }
    }

    private AdbPairingClient() {}

    static Result pair(String host, int port, String pairingCode, AdbIdentity identity) throws Exception {
        byte[] password = pairingCode.getBytes(StandardCharsets.UTF_8);
        Socket socket = new Socket();
        try {
            socket.connect(new InetSocketAddress(host, port), 12_000);
            socket.setSoTimeout(20_000);
            socket.setTcpNoDelay(true);

            ExportingTlsClientProtocol protocol = new ExportingTlsClientProtocol(
                socket.getInputStream(), socket.getOutputStream());
            PairingTlsClient client = new PairingTlsClient(identity);
            protocol.connect(client);
            if (client.serverPublicKeySha256.isEmpty()) {
                throw new IllegalStateException("ADB TLS public key was not received");
            }
            byte[] exporter = protocol.exportKeyingMaterial("adb-label\0", null, EXPORTER_SIZE);
            if (exporter == null || exporter.length != EXPORTER_SIZE) {
                throw new IllegalStateException("TLS channel binding failed");
            }

            byte[] combined = new byte[password.length + exporter.length];
            System.arraycopy(password, 0, combined, 0, password.length);
            System.arraycopy(exporter, 0, combined, password.length, exporter.length);
            Arrays.fill(password, (byte) 0);
            Arrays.fill(exporter, (byte) 0);

            Spake2 spake2 = Spake2.client(combined, new SecureRandom());
            Arrays.fill(combined, (byte) 0);
            DataInputStream input = new DataInputStream(protocol.getInputStream());
            OutputStream output = protocol.getOutputStream();

            PairingPacket ownMessage = new PairingPacket(TYPE_SPAKE2, spake2.message());
            ownMessage.write(output);
            PairingPacket peerMessage = PairingPacket.read(input, TYPE_SPAKE2);
            byte[] keyMaterial = spake2.process(peerMessage.payload);

            AesGcmCipher cipher = new AesGcmCipher(keyMaterial);
            Arrays.fill(keyMaterial, (byte) 0);
            byte[] peerInfo = peerInfo(identity.adbPublicKey);
            byte[] encrypted = cipher.encrypt(peerInfo);
            new PairingPacket(TYPE_PEER_INFO, encrypted).write(output);

            PairingPacket peerEncrypted = PairingPacket.read(input, TYPE_PEER_INFO);
            byte[] theirInfo = cipher.decrypt(peerEncrypted.payload);
            if (theirInfo.length != PEER_INFO_SIZE) {
                throw new IllegalStateException("invalid ADB peer info size");
            }
            if ((theirInfo[0] & 0xff) != 1) {
                throw new IllegalStateException("ADB device did not return a pairing GUID");
            }
            String guid = readNulString(theirInfo, 1);
            if (guid.isEmpty()) throw new IllegalStateException("ADB pairing GUID is empty");
            return new Result(guid, client.serverPublicKeySha256);
        } finally {
            try {
                socket.close();
            } catch (Exception ignored) {
                // Best-effort cleanup.
            }
        }
    }

    private static byte[] peerInfo(String adbPublicKey) {
        byte[] info = new byte[PEER_INFO_SIZE];
        info[0] = 0;
        byte[] key = adbPublicKey.getBytes(StandardCharsets.UTF_8);
        if (key.length >= PEER_INFO_SIZE) throw new IllegalArgumentException("ADB public key is too long");
        System.arraycopy(key, 0, info, 1, key.length);
        return info;
    }

    private static String readNulString(byte[] data, int offset) {
        int end = offset;
        while (end < data.length && data[end] != 0) end++;
        return new String(data, offset, end - offset, StandardCharsets.UTF_8);
    }

    private static final class PairingTlsClient extends DefaultTlsClient {
        private final BcTlsCrypto crypto;
        private final AdbIdentity identity;
        private final Certificate certificate;
        private final AsymmetricKeyParameter privateKey;
        private String serverPublicKeySha256 = "";

        PairingTlsClient(AdbIdentity identity) throws Exception {
            super(new BcTlsCrypto(new SecureRandom()));
            this.crypto = (BcTlsCrypto) getCrypto();
            this.identity = identity;
            this.certificate = new Certificate(new TlsCertificate[] {
                crypto.createCertificate(identity.certificate.getEncoded()),
            });
            this.privateKey = PrivateKeyFactory.createKey(identity.privateKey.getEncoded());
        }

        @Override
        protected ProtocolVersion[] getSupportedVersions() {
            return new ProtocolVersion[] { ProtocolVersion.TLSv13 };
        }

        @Override
        protected int[] getSupportedCipherSuites() {
            return new int[] {
                CipherSuite.TLS_AES_128_GCM_SHA256,
                CipherSuite.TLS_AES_256_GCM_SHA384,
                CipherSuite.TLS_CHACHA20_POLY1305_SHA256,
            };
        }

        @Override
        public TlsAuthentication getAuthentication() {
            return new TlsAuthentication() {
                @Override
                public void notifyServerCertificate(TlsServerCertificate serverCertificate) {
                    // Pairing authenticates the peer through SPAKE2, so the
                    // self-signed TLS certificate is intentionally not trusted
                    // as an identity. Its public key is pinned for the later ADB
                    // shell connection.
                    try {
                        Certificate chain = serverCertificate.getCertificate();
                        byte[] leaf = chain.getCertificateAt(0).getEncoded();
                        java.security.cert.X509Certificate certificate =
                            (java.security.cert.X509Certificate) java.security.cert.CertificateFactory
                                .getInstance("X.509")
                                .generateCertificate(new java.io.ByteArrayInputStream(leaf));
                        serverPublicKeySha256 = sha256Hex(certificate.getPublicKey().getEncoded());
                    } catch (Exception error) {
                        serverPublicKeySha256 = "";
                    }
                }

                @Override
                public TlsCredentials getClientCredentials(CertificateRequest request) {
                    SignatureAndHashAlgorithm algorithm = chooseRsaPss(request);
                    return new BcDefaultTlsCredentialedSigner(
                        new TlsCryptoParameters(context),
                        crypto,
                        privateKey,
                        certificate,
                        algorithm);
                }
            };
        }

        private static String sha256Hex(byte[] data) throws Exception {
            byte[] digest = MessageDigest.getInstance("SHA-256").digest(data);
            StringBuilder out = new StringBuilder(digest.length * 2);
            for (byte value : digest) out.append(String.format("%02x", value & 0xff));
            return out.toString();
        }

        private SignatureAndHashAlgorithm chooseRsaPss(CertificateRequest request) {
            if (request != null && request.getSupportedSignatureAlgorithms() != null) {
                for (Object item : request.getSupportedSignatureAlgorithms()) {
                    SignatureAndHashAlgorithm candidate = (SignatureAndHashAlgorithm) item;
                    short signature = candidate.getSignature();
                    if (signature == SignatureAndHashAlgorithm.rsa_pss_rsae_sha256.getSignature()) {
                        return SignatureAndHashAlgorithm.rsa_pss_rsae_sha256;
                    }
                }
            }
            return SignatureAndHashAlgorithm.rsa_pss_rsae_sha256;
        }
    }

    private static final class ExportingTlsClientProtocol extends TlsClientProtocol {
        ExportingTlsClientProtocol(java.io.InputStream input, OutputStream output) {
            super(input, output);
        }

        byte[] exportKeyingMaterial(String label, byte[] context, int length) {
            return getContext().exportKeyingMaterial(label, context, length);
        }
    }

    private static final class PairingPacket {
        final byte type;
        final byte[] payload;

        PairingPacket(byte type, byte[] payload) {
            this.type = type;
            this.payload = payload;
        }

        void write(OutputStream output) throws Exception {
            if (payload.length == 0 || payload.length > PEER_INFO_SIZE * 2) {
                throw new IllegalArgumentException("invalid pairing payload");
            }
            byte[] header = new byte[6];
            header[0] = VERSION;
            header[1] = type;
            header[2] = (byte) (payload.length >>> 24);
            header[3] = (byte) (payload.length >>> 16);
            header[4] = (byte) (payload.length >>> 8);
            header[5] = (byte) payload.length;
            output.write(header);
            output.write(payload);
            output.flush();
        }

        static PairingPacket read(DataInputStream input, byte expectedType) throws Exception {
            byte[] header = new byte[6];
            input.readFully(header);
            if (header[0] != VERSION) throw new IllegalStateException("unsupported ADB pairing version");
            if (header[1] != expectedType) throw new IllegalStateException("unexpected ADB pairing packet");
            int length = ((header[2] & 0xff) << 24)
                | ((header[3] & 0xff) << 16)
                | ((header[4] & 0xff) << 8)
                | (header[5] & 0xff);
            if (length <= 0 || length > PEER_INFO_SIZE * 2) {
                throw new IllegalStateException("invalid ADB pairing payload length");
            }
            byte[] payload = new byte[length];
            try {
                input.readFully(payload);
            } catch (EOFException error) {
                throw new IllegalStateException("ADB pairing connection closed", error);
            }
            return new PairingPacket(header[1], payload);
        }
    }

    private static final class AesGcmCipher {
        private static final byte[] INFO = "adb pairing_auth aes-128-gcm key".getBytes(StandardCharsets.US_ASCII);
        private final SecretKeySpec key;
        private long encryptionSequence;
        private long decryptionSequence;

        AesGcmCipher(byte[] keyMaterial) throws Exception {
            this.key = new SecretKeySpec(hkdfSha256(keyMaterial, INFO, 16), "AES");
        }

        byte[] encrypt(byte[] plaintext) throws Exception {
            return crypt(Cipher.ENCRYPT_MODE, plaintext, encryptionSequence++);
        }

        byte[] decrypt(byte[] ciphertext) throws Exception {
            return crypt(Cipher.DECRYPT_MODE, ciphertext, decryptionSequence++);
        }

        private byte[] crypt(int mode, byte[] input, long sequence) throws Exception {
            byte[] nonce = new byte[12];
            for (int i = 0; i < 8; i++) nonce[i] = (byte) (sequence >>> (8 * i));
            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(mode, key, new GCMParameterSpec(128, nonce));
            return cipher.doFinal(input);
        }

        private static byte[] hkdfSha256(byte[] input, byte[] info, int length) throws Exception {
            byte[] salt = new byte[32];
            Mac mac = Mac.getInstance("HmacSHA256");
            mac.init(new SecretKeySpec(salt, "HmacSHA256"));
            byte[] prk = mac.doFinal(input);
            mac.init(new SecretKeySpec(prk, "HmacSHA256"));
            byte[] out = new byte[length];
            byte[] previous = new byte[0];
            int offset = 0;
            int counter = 1;
            while (offset < length) {
                mac.update(previous);
                mac.update(info);
                mac.update((byte) counter);
                previous = mac.doFinal();
                int copy = Math.min(previous.length, length - offset);
                System.arraycopy(previous, 0, out, offset, copy);
                offset += copy;
                counter++;
            }
            Arrays.fill(prk, (byte) 0);
            return out;
        }
    }
}
