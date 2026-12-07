package com.lolstats.auth;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

import com.lolstats.common.AppException;
import com.lolstats.common.Db;
import com.lolstats.common.ErrorCode;
import java.time.Instant;
import java.util.HashMap;
import java.util.Map;
import java.util.function.Consumer;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.transaction.TransactionStatus;
import org.springframework.transaction.support.TransactionTemplate;

/** Verify / resend / login / session flows of AuthService against a mocked database. */
class AuthFlowTest {
    private static final String ID = "11111111-1111-1111-1111-111111111111";

    private Db db;
    private Mailer mailer;
    private AuthService auth;

    @BeforeEach
    @SuppressWarnings("unchecked")
    void setUp() {
        db = mock(Db.class);
        mailer = mock(Mailer.class);
        TransactionTemplate tx = mock(TransactionTemplate.class);
        doAnswer(inv -> {
            ((Consumer<TransactionStatus>) inv.getArgument(0)).accept(null);
            return null;
        }).when(tx).executeWithoutResult(any());
        auth = new AuthService(db, mailer, tx);
    }

    private Map<String, Object> unverified(String code, Instant expires) {
        Map<String, Object> u = new HashMap<>();
        u.put("id", ID);
        u.put("email", "ana@example.com");
        u.put("auth_provider", "email");
        u.put("display_name", "Ana");
        u.put("email_verified", false);
        u.put("verification_code", code);
        u.put("verification_expires_at", expires);
        u.put("verification_attempts", 0);
        return u;
    }

    private void userIs(Map<String, Object> u) {
        when(db.one(contains("FROM users WHERE lower(email)"), eq("ana@example.com"))).thenReturn(u);
    }

    private void attemptNumberIs(int n) {
        when(db.one(contains("verification_attempts = verification_attempts + 1"), eq(ID)))
                .thenReturn(Map.of("verification_attempts", n));
    }

    private static ErrorCode codeOf(Runnable r) {
        return assertThrows(AppException.class, r::run).code();
    }

    @Test
    void wrongCodeIsRejectedAndCountedAtomically() {
        userIs(unverified("123456", Instant.now().plusSeconds(600)));
        attemptNumberIs(1);
        assertEquals(ErrorCode.INVALID_CODE, codeOf(() -> auth.verifyEmail("ana@example.com", "000000")));
        verify(db, never()).update(contains("email_verified = true"), any(), any());
    }

    @Test
    void fifthWrongCodeDropsTheCode() {
        userIs(unverified("123456", Instant.now().plusSeconds(600)));
        attemptNumberIs(5);
        assertEquals(ErrorCode.CODE_EXPIRED, codeOf(() -> auth.verifyEmail("ana@example.com", "000000")));
        verify(db).update(contains("verification_code = NULL"), eq(ID));
    }

    @Test
    void sixthAttemptIsRefusedEvenWithTheRightCode() {
        // parallel guesses: the database counter already passed the limit when this request arrives
        userIs(unverified("123456", Instant.now().plusSeconds(600)));
        attemptNumberIs(6);
        assertEquals(ErrorCode.CODE_EXPIRED, codeOf(() -> auth.verifyEmail("ana@example.com", "123456")));
        verify(db, never()).update(contains("email_verified = true"), any(), any());
    }

    @Test
    void rightCodeVerifiesAndOpensASession() {
        userIs(unverified("123456", Instant.now().plusSeconds(600)));
        attemptNumberIs(1);
        when(db.update(contains("email_verified = true"), eq(ID), eq("123456"))).thenReturn(1);
        Map<String, Object> res = auth.verifyEmail("ana@example.com", "123456");
        assertNotNull(res.get("token"));
        verify(db).update(contains("INSERT INTO auth_sessions"), any(), eq(ID), any());
    }

    @Test
    void expiredCodeIsRefused() {
        userIs(unverified("123456", Instant.now().minusSeconds(1)));
        assertEquals(ErrorCode.CODE_EXPIRED, codeOf(() -> auth.verifyEmail("ana@example.com", "123456")));
    }

    @Test
    void resendWithinCooldownIsRateLimited() {
        // code sent 10 seconds ago: it expires CODE_TTL after it was sent
        userIs(unverified("123456", Instant.now().plus(AuthService.CODE_TTL).minusSeconds(10)));
        assertEquals(ErrorCode.RATE_LIMITED, codeOf(() -> auth.resendCode("ana@example.com")));
        verifyNoInteractions(mailer);
    }

    @Test
    void resendAfterCooldownSendsANewCode() {
        userIs(unverified("123456", Instant.now().plus(AuthService.CODE_TTL).minusSeconds(120)));
        auth.resendCode("ana@example.com");
        verify(mailer).send(eq("ana@example.com"), anyString(), anyString());
    }

    @Test
    void loginOfUnverifiedAccountIsRefused() {
        Map<String, Object> u = unverified(null, null);
        u.put("password_hash", new org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder().encode("secret1"));
        userIs(u);
        assertEquals(ErrorCode.EMAIL_NOT_VERIFIED, codeOf(() -> auth.login("ana@example.com", "secret1")));
    }

    @Test
    void expiredOrUnknownSessionIsUnauthorized() {
        // the query only matches sessions with expires_at > now(), so an expired one finds nothing
        when(db.one(contains("FROM auth_sessions"), anyString())).thenReturn(null);
        assertEquals(ErrorCode.UNAUTHORIZED, codeOf(() -> auth.me("Bearer old-token")));
        assertEquals(ErrorCode.UNAUTHORIZED, codeOf(() -> auth.me(null)));
    }

    @Test
    void linkRiotAccountSavesItOnTheServer() {
        Map<String, Object> u = unverified(null, null);
        u.put("email_verified", true);
        when(db.one(contains("FROM auth_sessions"), anyString())).thenReturn(u);
        auth.linkRiotAccount("Bearer tok", " Caps#EUW ", "EUW");
        verify(db).update(contains("SET linked_riot_id = ?"), eq("Caps#EUW"), eq("EUW"), eq(ID));
    }

    @Test
    void unknownEmailsAreNotRevealed() {
        when(db.one(contains("FROM users WHERE lower(email)"), anyString())).thenReturn(null);
        assertEquals("CODE_SENT", auth.resendCode("nobody@example.com").get("status"));
        assertEquals(ErrorCode.INVALID_CODE, codeOf(() -> auth.verifyEmail("nobody@example.com", "123456")));
        verifyNoInteractions(mailer);
    }

    @Test
    void passwordsOver72BytesAreRejected() {
        String longUnicode = "ă".repeat(40); // 40 characters but 80 bytes: BCrypt would silently cut it
        assertEquals(ErrorCode.INVALID_PARAMETER,
                codeOf(() -> auth.register("Ana", "ana@example.com", longUnicode, null, null)));
    }
}
