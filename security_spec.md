# Security Specification — Leen (لِـين) Personal Assistant & Private Companion

## 1. Data Invariants & Relationship Mapping
- **Master Source of Truth**: `/users/{userId}` anchors all user data. Every document in every subcollection must have `ownerId == request.auth.uid == userId`.
- **Verified Identity**: All reads/writes require `request.auth != null && request.auth.token.email_verified == true`.
- **Thread Hierarchy**: `/users/{userId}/threads/{threadId}/messages/{messageId}` requires the parent thread to exist and belong to `request.auth.uid` (Master Gate via `get()`).
- **Goal Hierarchy**: `/users/{userId}/goals/{goalId}/steps/{stepId}` requires the parent goal to exist and belong to `request.auth.uid` (Master Gate via `get()`).
- **Immutability**: `ownerId`, `createdAt`, `threadId`, and `goalId` cannot be altered after creation. `ChatMessage` documents are strictly append-only (no client updates).
- **Terminal State Locking**: Once a `Goal` reaches `status == 'completed'`, it cannot be mutated further by client updates (users may delete it or create a new goal).
- **Temporal Integrity**: `createdAt` must equal `request.time` on create; `updatedAt` must equal `request.time` on create and update.
- **PII Isolation**: User email is stored solely under `/users/{userId}` and readable only by the verified owner (`isOwner(userId)`).
- **Path Hardening**: All single-document path IDs (`userId`, `threadId`, `messageId`, `goalId`, `stepId`, `memoryId`) are validated with `isValidId()`.

## 2. The "Dirty Dozen" Adversarial Payloads (All Must Fail with PERMISSION_DENIED)
1. **Cross-User Profile Read**: User B reads `/users/{userA}` -> DENIED (owner mismatch).
2. **Unverified Email Spoof**: Request with `email_verified: false` writes to `/users/{uid}` -> DENIED.
3. **Shadow Field Injection on Profile**: Create `/users/{uid}` with extra field `isAdmin: true` -> DENIED (`hasOnly`).
4. **Owner Spoofing on Goal**: User A creates `/users/{userA}/goals/g1` with `ownerId: userB` -> DENIED.
5. **Orphaned Message Write**: User A creates message inside non-existent `/threads/missing/messages/m1` -> DENIED (Master Gate `exists`/`get`).
6. **Client-Spoofed Timestamp**: Create memory with `createdAt: Timestamp(2020-01-01)` instead of `serverTimestamp()` -> DENIED (`createdAt == request.time`).
7. **Post-Completion Goal Mutation**: Update a `Goal` whose existing `status == 'completed'` to change `title` or `status` -> DENIED (terminal state lock).
8. **ID Poisoning**: Create a goal with 200-char ID or invalid characters (`goal$$$bad`) -> DENIED (`isValidId`).
9. **Value Poisoning on Memory Content**: Update memory `content` with a 2000-character string (> 600 limit) -> DENIED (`isValidMemoryNote`).
10. **Immutable Field Hijack**: Update a `ChatThread` attempting to change `createdAt` or `ownerId` -> DENIED (`affectedKeys().hasOnly(...)` + immutability check).
11. **Unbounded Array Attack**: Create `ChatMessage` with `actionsTaken` containing 25 entries -> DENIED (`size() <= 10`).
12. **Blanket List Query**: User B lists `/users/{userA}/memories` -> DENIED (`isOwner(userId) && resource.data.ownerId == request.auth.uid`).
