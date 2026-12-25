using System.Security.Cryptography;
using System.Text;
using System.Xml.Linq;
using MeetMesh.Core.Options;
using Microsoft.AspNetCore.DataProtection;
using Microsoft.AspNetCore.DataProtection.KeyManagement;
using Microsoft.AspNetCore.DataProtection.XmlEncryption;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Options;

namespace MeetMesh.Core.Security;

/// <summary>
/// Encrypts ASP.NET Core Data Protection XML keys at rest using AES-256-GCM derived from
/// <see cref="MeetMeshOptions.DataProtectionMasterKey"/> via HKDF-SHA256.
/// </summary>
public sealed class MasterKeyXmlEncryptor(string masterKey) : IXmlEncryptor
{
    private const int NonceSize = 12;
    private const int TagSize = 16;
    private static readonly byte[] HkdfSalt = Encoding.UTF8.GetBytes(
        "meet-mesh.data-protection.master-key.v1"
    );
    private static readonly byte[] HkdfInfo = Encoding.UTF8.GetBytes("aes-256-gcm-key-encryption");

    private readonly byte[] _derivedKey = DeriveKey(masterKey);

    public EncryptedXmlInfo Encrypt(XElement plaintextElement)
    {
        ArgumentNullException.ThrowIfNull(plaintextElement);

        var plaintextBytes = Encoding.UTF8.GetBytes(
            plaintextElement.ToString(SaveOptions.DisableFormatting)
        );
        var nonce = RandomNumberGenerator.GetBytes(NonceSize);
        var ciphertext = new byte[plaintextBytes.Length];
        var tag = new byte[TagSize];

        using (var aes = new AesGcm(_derivedKey, TagSize))
        {
            aes.Encrypt(nonce, plaintextBytes, ciphertext, tag, HkdfInfo);
        }

        var payload = new byte[NonceSize + TagSize + ciphertext.Length];
        Buffer.BlockCopy(nonce, 0, payload, 0, NonceSize);
        Buffer.BlockCopy(tag, 0, payload, NonceSize, TagSize);
        Buffer.BlockCopy(ciphertext, 0, payload, NonceSize + TagSize, ciphertext.Length);

        var element = new XElement(
            "meet-mesh-encrypted-key",
            new XElement("value", Convert.ToBase64String(payload))
        );

        return new EncryptedXmlInfo(element, typeof(MasterKeyXmlDecryptor));
    }

    internal static byte[] DeriveKey(string masterKey)
    {
        if (string.IsNullOrWhiteSpace(masterKey))
        {
            throw new InvalidOperationException(
                "MeetMesh:DataProtectionMasterKey must not be empty."
            );
        }

        var ikm = Encoding.UTF8.GetBytes(masterKey);
        return HKDF.DeriveKey(HashAlgorithmName.SHA256, ikm, outputLength: 32, HkdfSalt, HkdfInfo);
    }

    internal static XElement DecryptElement(XElement encryptedElement, string masterKey)
    {
        ArgumentNullException.ThrowIfNull(encryptedElement);

        var valueBase64 = encryptedElement.Element("value")?.Value
            ?? throw new CryptographicException(
                "Encrypted Data Protection key element is missing <value>."
            );

        var payload = Convert.FromBase64String(valueBase64);
        if (payload.Length < NonceSize + TagSize)
        {
            throw new CryptographicException("Encrypted Data Protection key payload is truncated.");
        }

        var key = DeriveKey(masterKey);
        var nonce = payload.AsSpan(0, NonceSize);
        var tag = payload.AsSpan(NonceSize, TagSize);
        var ciphertext = payload.AsSpan(NonceSize + TagSize);
        var plaintext = new byte[ciphertext.Length];

        using (var aes = new AesGcm(key, TagSize))
        {
            aes.Decrypt(nonce, ciphertext, tag, plaintext, HkdfInfo);
        }

        var xml = Encoding.UTF8.GetString(plaintext);
        return XElement.Parse(xml);
    }
}

public sealed class MasterKeyXmlDecryptor(IServiceProvider services) : IXmlDecryptor
{
    public XElement Decrypt(XElement encryptedElement)
    {
        var masterKey = services
            .GetRequiredService<IOptions<MeetMeshOptions>>()
            .Value.DataProtectionMasterKey;
        if (string.IsNullOrWhiteSpace(masterKey))
        {
            throw new InvalidOperationException(
                "MeetMesh:DataProtectionMasterKey is required to decrypt stored Data Protection keys."
            );
        }

        return MasterKeyXmlEncryptor.DecryptElement(encryptedElement, masterKey);
    }
}

public static class DataProtectionMasterKeyExtensions
{
    public static IDataProtectionBuilder ProtectKeysWithMeetMeshMasterKey(
        this IDataProtectionBuilder builder,
        string masterKey
    )
    {
        var encryptor = new MasterKeyXmlEncryptor(masterKey);
        builder.Services.Configure<KeyManagementOptions>(options =>
        {
            options.XmlEncryptor = encryptor;
        });
        return builder;
    }
}
