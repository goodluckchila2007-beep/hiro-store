# Hiro Store customer support operations

## Customer experience
- Customer-facing storefront support chat was removed at the user's request. Existing support APIs and conversation records are retained.
- The chat requires a signed-in customer account so conversations remain linked to the correct customer.
- Customers can choose an issue type and optionally link one of their own recent orders.
- Messages are limited to 3,000 characters. Customer messages are rate-limited.
- The customer can view the latest conversation, including its resolved status. Sending a new message after resolution creates a new open conversation.

## Administrator experience
- Sign in using an administrator account, open `/admin`, then choose Support inbox (or open `/admin/support` directly).
- The inbox offers Open, Resolved and All filters.
- Select a conversation to read the full message history and customer/order details.
- Replying to a resolved conversation reopens it.
- Use Resolve only when the customer issue has been handled; resolved conversations remain in the inbox history.
- Admin replies are rate-limited and limited to 3,000 characters.

## Data and safety
- `support_conversations` and `support_messages` are created using additive `CREATE TABLE IF NOT EXISTS` migrations.
- Customer messages are tied to the authenticated user; order references are checked against that user's own orders.
- Admin routes require the existing admin session. Mutating requests require the existing CSRF token.
- Existing failed/cancelled-order complaints and complaint messages remain separate for backward compatibility and are not deleted.
- Support inbox polling/email notifications, attachments and staff assignment are not yet implemented.
- Verify all workflows against a restored staging database before production use.
