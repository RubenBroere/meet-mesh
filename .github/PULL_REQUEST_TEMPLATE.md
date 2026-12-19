## Summary

<!-- Describe what this PR changes and why. -->

## Type of Change

- [ ] Bug fix
- [ ] New feature
- [ ] Refactor / cleanup
- [ ] Security fix
- [ ] Documentation / CI / infrastructure

## Verification

- [ ] `dotnet test MeetMesh.slnx -c Release` passes
- [ ] `cd src/MeetMesh.Web && npm run lint && npm run typecheck && npm test && npm run build` passes (if frontend/API changed)
- [ ] `npm run generate:api` updated generated types (if backend DTOs/endpoints changed)
- [ ] Updated relevant docs in `docs/` or `README.md` (if behavior or configuration changed)

## Notes for Reviewers

<!-- Optional: rollout steps, migration notes, screenshots, or edge cases to focus on. -->
