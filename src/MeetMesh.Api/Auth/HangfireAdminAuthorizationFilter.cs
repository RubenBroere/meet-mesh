using Hangfire.Dashboard;

namespace MeetMesh.Api.Auth;

public sealed class HangfireAdminAuthorizationFilter : IDashboardAuthorizationFilter
{
    public bool Authorize(DashboardContext context)
    {
        var httpContext = context.GetHttpContext();
        var user = httpContext.User;
        if (user.Identity?.IsAuthenticated != true)
        {
            return false;
        }

        return user.IsInRole(LocalAuthExtensions.AdminRoleName);
    }
}
