using System.Reflection;
using System.Text.Json.Nodes;
using System.Text.Json.Serialization;
using Microsoft.AspNetCore.OpenApi;
using Microsoft.OpenApi;
using NodaTime;
using Scalar.AspNetCore;

namespace MeetMesh.Api.OpenApi;

public static class OpenApiExtensions
{
    public const string DocumentName = "v1";
    public const string OpenApiRoutePattern = "/openapi/{documentName}.json";
    public const string ScalarRoutePrefix = "/api-docs";

    public static IServiceCollection AddMeetMeshOpenApi(this IServiceCollection services)
    {
        services.AddOpenApi(DocumentName, options =>
        {
            options.AddDocumentTransformer(
                (document, _, _) =>
                {
                    document.Info = new OpenApiInfo
                    {
                        Title = "MeetMesh API",
                        Version = DocumentName,
                        Description =
                            "Development-only OpenAPI specification for MeetMesh. "
                            + "Authenticated endpoints use the HttpOnly `meet-mesh.session` cookie issued by local sign-in, "
                            + "and state-changing `/api/*` mutations require the `X-Requested-With: XMLHttpRequest` CSRF header.",
                    };

                    return Task.CompletedTask;
                }
            );

            options.AddSchemaTransformer<NodaTimeOpenApiSchemaTransformer>();
            options.AddSchemaTransformer<RequiredPropertiesSchemaTransformer>();
        });

        return services;
    }

    public static IEndpointRouteBuilder MapMeetMeshDevApiDocs(
        this IEndpointRouteBuilder app,
        bool includeScalarUi
    )
    {
        app.MapOpenApi(OpenApiRoutePattern).AllowAnonymous();

        if (includeScalarUi)
        {
            app.MapScalarApiReference(ScalarRoutePrefix, options =>
                {
                    options.WithTitle("MeetMesh API (Dev)");
                    options.WithOpenApiRoutePattern(OpenApiRoutePattern);
                })
                .AllowAnonymous();
        }

        return app;
    }
}

internal sealed class NodaTimeOpenApiSchemaTransformer : IOpenApiSchemaTransformer
{
    private static readonly string[] ValidIsoDaysOfWeek =
    [
        nameof(IsoDayOfWeek.Monday),
        nameof(IsoDayOfWeek.Tuesday),
        nameof(IsoDayOfWeek.Wednesday),
        nameof(IsoDayOfWeek.Thursday),
        nameof(IsoDayOfWeek.Friday),
        nameof(IsoDayOfWeek.Saturday),
        nameof(IsoDayOfWeek.Sunday),
    ];

    public Task TransformAsync(
        OpenApiSchema schema,
        OpenApiSchemaTransformerContext context,
        CancellationToken cancellationToken
    )
    {
        var rawType = context.JsonTypeInfo.Type;
        var targetType = Nullable.GetUnderlyingType(rawType) ?? rawType;

        if (targetType == typeof(Instant))
        {
            schema.Type = JsonSchemaType.String;
            schema.Format = "date-time";
            schema.Properties?.Clear();
            schema.Required?.Clear();
            schema.AdditionalProperties = null;
        }
        else if (targetType == typeof(IsoDayOfWeek))
        {
            schema.Type = JsonSchemaType.String;
            schema.Format = null;
            schema.Enum = ValidIsoDaysOfWeek
                .Select(day => (JsonNode)JsonValue.Create(day)!)
                .ToList();
        }
        else if (targetType.IsEnum && schema.Enum is { Count: > 0 })
        {
            schema.Type = JsonSchemaType.String;
        }
        else if (
            IsNumericType(targetType)
            && schema.Type is { } numericType
            && numericType.HasFlag(JsonSchemaType.String)
        )
        {
            // ASP.NET Core web JSON defaults include AllowReadingFromString, which causes
            // OpenAPI to emit ["integer", "string"] + regex pattern; normalize back to pure numeric types.
            schema.Type = numericType & ~JsonSchemaType.String;
            schema.Pattern = null;
        }

        return Task.CompletedTask;
    }

    private static bool IsNumericType(Type type) =>
        type == typeof(byte)
        || type == typeof(sbyte)
        || type == typeof(short)
        || type == typeof(ushort)
        || type == typeof(int)
        || type == typeof(uint)
        || type == typeof(long)
        || type == typeof(ulong)
        || type == typeof(float)
        || type == typeof(double)
        || type == typeof(decimal);
}

internal sealed class RequiredPropertiesSchemaTransformer : IOpenApiSchemaTransformer
{
    public Task TransformAsync(
        OpenApiSchema schema,
        OpenApiSchemaTransformerContext context,
        CancellationToken cancellationToken
    )
    {
        if (schema.Properties is null || schema.Properties.Count == 0)
        {
            return Task.CompletedTask;
        }

        var clrType = context.JsonTypeInfo.Type;
        if (
            clrType.Namespace is null
            || !clrType.Namespace.StartsWith("MeetMesh.", StringComparison.Ordinal)
        )
        {
            return Task.CompletedTask;
        }

        var ctorParams = clrType
            .GetConstructors(BindingFlags.Public | BindingFlags.Instance)
            .OrderByDescending(c => c.GetParameters().Length)
            .FirstOrDefault()
            ?.GetParameters()
            .ToDictionary(p => p.Name ?? string.Empty, p => p, StringComparer.OrdinalIgnoreCase);

        schema.Required ??= new HashSet<string>(StringComparer.Ordinal);

        foreach (var jsonProp in context.JsonTypeInfo.Properties)
        {
            if (!schema.Properties.ContainsKey(jsonProp.Name))
            {
                continue;
            }

            if (jsonProp.AttributeProvider is PropertyInfo propInfo)
            {
                var jsonIgnore = propInfo.GetCustomAttribute<JsonIgnoreAttribute>();
                if (
                    jsonIgnore is
                    {
                        Condition: JsonIgnoreCondition.WhenWritingNull
                            or JsonIgnoreCondition.WhenWritingDefault
                    }
                )
                {
                    continue;
                }

                if (
                    ctorParams is not null
                    && ctorParams.TryGetValue(propInfo.Name, out var matchingParam)
                    && matchingParam.HasDefaultValue
                )
                {
                    continue;
                }
            }

            schema.Required.Add(jsonProp.Name);
        }

        return Task.CompletedTask;
    }
}
