using MeetMesh.Core.Security;
using Xunit;

namespace MeetMesh.Core.Tests;

public sealed class PasswordHashingServiceTests
{
    private readonly PasswordHashingService _sut = new();

    [Fact]
    public void HashAndVerify_SucceedsForValidPassword_AndGeneratesUniqueSalts()
    {
        const string password = "correct-horse-battery-staple";

        var hash1 = _sut.HashPassword(password);
        var hash2 = _sut.HashPassword(password);

        Assert.NotEqual(hash1, hash2);
        Assert.StartsWith("v1$", hash1, StringComparison.Ordinal);
        Assert.Equal(PasswordVerificationResult.Success, _sut.VerifyPassword(password, hash1));
        Assert.Equal(PasswordVerificationResult.Success, _sut.VerifyPassword(password, hash2));
        Assert.Equal(
            PasswordVerificationResult.Failed,
            _sut.VerifyPassword("wrong-password-1234", hash1)
        );
    }

    [Fact]
    public void VerifyPassword_RejectsMalformedOrTamperedHashes()
    {
        var validHash = _sut.HashPassword("super-secure-password-123");
        var tamperedHash =
            validHash[..^2] + (validHash.EndsWith("AA", StringComparison.Ordinal) ? "BB" : "AA");

        Assert.Equal(
            PasswordVerificationResult.Failed,
            _sut.VerifyPassword("super-secure-password-123", tamperedHash)
        );
        Assert.Equal(
            PasswordVerificationResult.Failed,
            _sut.VerifyPassword("super-secure-password-123", "not-a-hash")
        );
        Assert.Equal(
            PasswordVerificationResult.Failed,
            _sut.VerifyPassword("super-secure-password-123", "v2$210000$abc$def")
        );
        Assert.Equal(PasswordVerificationResult.Failed, _sut.VerifyPassword("", validHash));
    }

    [Fact]
    public void VerifyDummy_CompletesWithoutThrowing()
    {
        _sut.VerifyDummy("any-candidate-password");
        _sut.VerifyDummy(string.Empty);
    }

    [Theory]
    [InlineData(null, false)]
    [InlineData("", false)]
    [InlineData("           ", false)]
    [InlineData("short123456", false)]
    [InlineData("exactly12chr", true)]
    [InlineData("a-strong-passphrase-for-meet-mesh", true)]
    public void ValidatePasswordPolicy_EnforcesLengthBounds(string? password, bool expectedValid)
    {
        var error = _sut.ValidatePasswordPolicy(password);
        Assert.Equal(expectedValid, error is null);
    }

    [Fact]
    public void ValidatePasswordPolicy_RejectsPasswordsLongerThanMax()
    {
        var maxAllowed = new string('x', PasswordHashingService.MaxPasswordLength);
        var tooLong = new string('x', PasswordHashingService.MaxPasswordLength + 1);

        Assert.Null(_sut.ValidatePasswordPolicy(maxAllowed));
        Assert.NotNull(_sut.ValidatePasswordPolicy(tooLong));
    }

    [Fact]
    public void GenerateActionToken_ProducesUrlSafeTokenAndDeterministicSha256HexHash()
    {
        var (plain1, hash1) = _sut.GenerateActionToken();
        var (plain2, hash2) = _sut.GenerateActionToken();

        Assert.NotEqual(plain1, plain2);
        Assert.NotEqual(hash1, hash2);
        Assert.DoesNotContain("+", plain1, StringComparison.Ordinal);
        Assert.DoesNotContain("/", plain1, StringComparison.Ordinal);
        Assert.DoesNotContain("=", plain1, StringComparison.Ordinal);
        Assert.Equal(64, hash1.Length);
        Assert.Equal(hash1, _sut.HashActionToken(plain1));
    }

    [Fact]
    public void GenerateSecurityStamp_ProducesUniqueNonEmptyHexStrings()
    {
        var stamp1 = _sut.GenerateSecurityStamp();
        var stamp2 = _sut.GenerateSecurityStamp();

        Assert.Equal(32, stamp1.Length);
        Assert.NotEqual(stamp1, stamp2);
    }
}
