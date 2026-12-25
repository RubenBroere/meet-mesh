using System.Globalization;
using System.Security.Cryptography;
using System.Text;

namespace MeetMesh.Core.Security;

public enum PasswordVerificationResult
{
    Failed = 0,
    Success = 1,
    SuccessRehashNeeded = 2,
}

public interface IPasswordHashingService
{
    string HashPassword(string password);
    PasswordVerificationResult VerifyPassword(string password, string storedHash);
    void VerifyDummy(string password);
    string? ValidatePasswordPolicy(string? password);
    (string PlainToken, string TokenHash) GenerateActionToken();
    string HashActionToken(string plainToken);
    string GenerateSecurityStamp();
}

public sealed class PasswordHashingService : IPasswordHashingService
{
    public const int MinPasswordLength = 12;
    public const int MaxPasswordLength = 128;

    private const string CurrentFormatVersion = "v1";
    private const int CurrentIterations = 210_000;
    private const int SaltByteLength = 16;
    private const int HashByteLength = 32;
    private const int ActionTokenByteLength = 32;
    private const int SecurityStampByteLength = 16;

    // Pre-computed dummy hash used to equalize timing when a login targets a nonexistent or inactive user.
    private readonly string _dummyHash;

    public PasswordHashingService()
    {
        _dummyHash = HashPassword("meet-mesh-timing-equalization-dummy-secret");
    }

    public string HashPassword(string password)
    {
        ArgumentException.ThrowIfNullOrEmpty(password);

        var salt = RandomNumberGenerator.GetBytes(SaltByteLength);
        var hash = Rfc2898DeriveBytes.Pbkdf2(
            Encoding.UTF8.GetBytes(password),
            salt,
            CurrentIterations,
            HashAlgorithmName.SHA256,
            HashByteLength
        );

        return string.Create(
            CultureInfo.InvariantCulture,
            $"{CurrentFormatVersion}${CurrentIterations}${Convert.ToBase64String(salt)}${Convert.ToBase64String(hash)}"
        );
    }

    public PasswordVerificationResult VerifyPassword(string password, string storedHash)
    {
        if (string.IsNullOrEmpty(password) || string.IsNullOrWhiteSpace(storedHash))
        {
            return PasswordVerificationResult.Failed;
        }

        var parts = storedHash.Split('$');
        if (
            parts.Length != 4
            || !string.Equals(parts[0], CurrentFormatVersion, StringComparison.Ordinal)
        )
        {
            return PasswordVerificationResult.Failed;
        }

        if (
            !int.TryParse(
                parts[1],
                NumberStyles.None,
                CultureInfo.InvariantCulture,
                out var iterations
            )
            || iterations < 10_000
            || iterations > 5_000_000
        )
        {
            return PasswordVerificationResult.Failed;
        }

        byte[] salt;
        byte[] expectedHash;
        try
        {
            salt = Convert.FromBase64String(parts[2]);
            expectedHash = Convert.FromBase64String(parts[3]);
        }
        catch (FormatException)
        {
            return PasswordVerificationResult.Failed;
        }

        if (salt.Length < 8 || expectedHash.Length < 16)
        {
            return PasswordVerificationResult.Failed;
        }

        var actualHash = Rfc2898DeriveBytes.Pbkdf2(
            Encoding.UTF8.GetBytes(password),
            salt,
            iterations,
            HashAlgorithmName.SHA256,
            expectedHash.Length
        );

        if (!CryptographicOperations.FixedTimeEquals(actualHash, expectedHash))
        {
            return PasswordVerificationResult.Failed;
        }

        return iterations < CurrentIterations
            ? PasswordVerificationResult.SuccessRehashNeeded
            : PasswordVerificationResult.Success;
    }

    public void VerifyDummy(string password)
    {
        _ = VerifyPassword(string.IsNullOrEmpty(password) ? "dummy" : password, _dummyHash);
    }

    public string? ValidatePasswordPolicy(string? password)
    {
        if (string.IsNullOrWhiteSpace(password))
        {
            return $"Password must be at least {MinPasswordLength} characters long.";
        }

        if (password.Length < MinPasswordLength)
        {
            return $"Password must be at least {MinPasswordLength} characters long.";
        }

        if (password.Length > MaxPasswordLength)
        {
            return $"Password must be at most {MaxPasswordLength} characters long.";
        }

        return null;
    }

    public (string PlainToken, string TokenHash) GenerateActionToken()
    {
        var bytes = RandomNumberGenerator.GetBytes(ActionTokenByteLength);
        var plainToken = Base64UrlEncode(bytes);
        return (plainToken, HashActionToken(plainToken));
    }

    public string HashActionToken(string plainToken)
    {
        ArgumentException.ThrowIfNullOrWhiteSpace(plainToken);
        var hashBytes = SHA256.HashData(Encoding.UTF8.GetBytes(plainToken.Trim()));
        return Convert.ToHexStringLower(hashBytes);
    }

    public string GenerateSecurityStamp()
    {
        return Convert.ToHexStringLower(RandomNumberGenerator.GetBytes(SecurityStampByteLength));
    }

    private static string Base64UrlEncode(byte[] bytes) =>
        Convert.ToBase64String(bytes).Replace('+', '-').Replace('/', '_').TrimEnd('=');
}
