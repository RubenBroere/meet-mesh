using MeetMesh.Core.Entities;
using Xunit;

namespace MeetMesh.Core.Tests;

public sealed class SyncedPollTests
{
    [Fact]
    public void SyncedPoll_NullableOverrideProperties_DefaultToNullForCleanInheritance()
    {
        var poll = new SyncedPoll
        {
            PollUrl = "https://lettucemeet.com/l/abc123",
            ExternalPollId = "abc123",
        };

        Assert.Null(poll.ParticipantName);
        Assert.Null(poll.ParticipantEmail);
        Assert.Null(poll.RespectWorkingHours);
        Assert.Null(poll.MarkBufferOverlapAsMaybe);
    }

    [Fact]
    public void ResolveEffectiveSettings_FollowsPollThenGroupThenDefaultsPrecedence()
    {
        var user = new User
        {
            DisplayName = "User Default",
            Email = "user@meet-mesh.local",
            PasswordHash = "test-hash",
            SecurityStamp = "test-stamp",
        };
        var group = new PollGroup
        {
            Name = "Social",
            ParticipantNameOverride = "Group Name",
            ParticipantEmailOverride = "group@meet-mesh.local",
            DefaultRespectWorkingHours = false,
            DefaultMarkBufferOverlapAsMaybe = true,
        };
        var poll = new SyncedPoll
        {
            PollUrl = "https://timeful.app/e/abc123",
            ExternalPollId = "abc123",
            Provider = PollProvider.Timeful,
            PollGroup = group,
        };

        // Inherits from group when poll properties are null
        Assert.Equal("Group Name", poll.ResolveEffectiveParticipantName(user));
        Assert.Equal("group@meet-mesh.local", poll.ResolveEffectiveParticipantEmail(user));
        Assert.False(poll.ResolveEffectiveRespectWorkingHours());
        Assert.True(poll.ResolveEffectiveMarkBufferOverlapAsMaybe());

        // Poll explicit values override group
        poll.ParticipantName = "Poll Override";
        poll.ParticipantEmail = "poll@meet-mesh.local";
        poll.RespectWorkingHours = true;
        poll.MarkBufferOverlapAsMaybe = false;

        Assert.Equal("Poll Override", poll.ResolveEffectiveParticipantName(user));
        Assert.Equal("poll@meet-mesh.local", poll.ResolveEffectiveParticipantEmail(user));
        Assert.True(poll.ResolveEffectiveRespectWorkingHours());
        Assert.False(poll.ResolveEffectiveMarkBufferOverlapAsMaybe());

        // Ungrouped poll with null overrides falls back to user & safe defaults
        var ungrouped = new SyncedPoll
        {
            PollUrl = "https://lettucemeet.com/l/def456",
            ExternalPollId = "def456",
            Provider = PollProvider.LettuceMeet,
        };
        Assert.Equal("User Default", ungrouped.ResolveEffectiveParticipantName(user));
        Assert.Equal("user@meet-mesh.local", ungrouped.ResolveEffectiveParticipantEmail(user));
        Assert.True(ungrouped.ResolveEffectiveRespectWorkingHours());
        Assert.False(ungrouped.ResolveEffectiveMarkBufferOverlapAsMaybe());
    }
}
