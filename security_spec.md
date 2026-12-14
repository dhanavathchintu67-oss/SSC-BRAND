# SSC BRAND Security Specification (Phase 0: Payload-First Security TDD)

## 1. Core Data Invariants
1. **Role Integrity & No Self-Promotion**: Standard users registering in `/users/{userId}` can only create accounts with `role == "buyer"` (unless verified as the bootstrapped admin or present in `/admins/{uid}`). Users cannot mutate their own `role` field.
2. **PII Isolation**: Emails, phone numbers, and shipping addresses are never stored on public `/users/{userId}` or `/sellers/{sellerId}` documents. They reside exclusively in `/users/{userId}/private/profile`, `/sellers/{sellerId}/private/info`, and `/orders/{orderId}` (which is strictly restricted to the owning `buyerId`, involved `sellerIds`, and `isAdmin()`).
3. **Seller Gate**: Only `approved` sellers (or admins) can create, update, or delete `/products/{productId}` listings, and `product.sellerId` must strictly equal `request.auth.uid`.
4. **Order Integrity & Terminal State Locking**: Orders must be created by the authenticated `buyerId` with `status == "placed"` and bounded `items` / `sellerIds` arrays (`<= 20`). Once an order reaches `"delivered"` or `"cancelled"`, non-admin mutations are blocked.
5. **Temporal Integrity & Strict Schema Keys**: All `createdAt` / `updatedAt` timestamps must match `request.time`, IDs must match `^[a-zA-Z0-9_-]+$` (`<= 128` chars), and shadow/ghost fields are blocked via `hasOnly()`.

## 2. The "Dirty Dozen" Adversarial Payloads (Expected: PERMISSION_DENIED)
1. **Self-Admin Escalation**: Creating `/users/attacker` with `{ role: "admin", ... }`.
2. **Role Mutation Shadow Update**: Updating `/users/buyer1` with `{ role: "seller", updatedAt: serverTimestamp() }`.
3. **Unverified Email Write**: Creating `/products/p1` when `request.auth.token.email_verified == false`.
4. **Auto-Approve Seller**: Creating `/sellers/attacker` with `{ status: "approved", ... }` as a non-admin.
5. **Cross-Seller Product Hijack**: Creating `/products/p1` with `sellerId: "victim_seller"` while signed in as `attacker`.
6. **Ghost Field Injection (Product)**: Updating `/products/p1` with an extra field `{ isFeaturedOverride: true }`.
7. **PII Snooping (`users/private`)**: Reading `/users/victim/private/profile` as another signed-in user.
8. **Order Scraping (`list` without filter)**: Running `getDocs(collection(db, "orders"))` as a non-admin buyer or seller.
9. **Spoofed Order Creation**: Creating `/orders/o1` with `buyerId: "other_user"` or `status: "delivered"`.
10. **Terminal Order Reopen**: Seller updating `/orders/o1` from `status: "cancelled"` back to `"confirmed"`.
11. **ID Poisoning**: Creating `/products/` + `"a".repeat(200)` or IDs with `$` / spaces.
12. **Client Timestamp Forgery**: Creating `/products/p1` with a backdated client `Date` instead of `request.time`.
