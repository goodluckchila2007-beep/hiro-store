# HIRO STORE Team Payroll — Stage 3

## Top-up commissions
- Commission is calculated only after a Monnify-paid order is fully fulfilled and every line has a positive recorded supplier cost.
- Eligible net profit is gross selling price (amount charged plus applied checkout discounts) less supplier cost, Monnify fee, promo discount, and recorded refunds.
- A member's configured basis-point rate is applied to the eligible net profit. Category-scoped rates use only the selected category's proportionate revenue, fee and refund allocation.
- Combined applicable rates are capped at 100% of eligible net profit.
- Entries are idempotent per order/member, remain pending until the Monnify fee is reconciled and the hold expires, and are reversed when the order is refunded or supplier fulfilment fails.

## Account marketplace shares
- The platform fee remains 10% of the sale price.
- Master Admin attributes each eligible sale to at most one active Operations & Support member and one active Marketing & Growth member.
- Each selected member's configurable account-gain rate defaults to 5% of the platform fee. For a ₦100,000 sale, the platform fee is ₦10,000 and a 5% share is ₦500 per selected role.
- Combined account-sale rates cannot exceed 100% of the platform fee. Unique transaction/member ledger keys prevent duplicate credits.
- Shares are created only after the verified manual seller payout is released. They remain pending for seven days, freeze during a refund request or payout hold, and reverse when a refund is completed.
- A sale with no explicit staff attribution creates no team commission.

## Bonuses and withdrawals
- Task bonus values remain Admin-editable and are credited only after Admin approves a submitted task.
- Top-up and account-sale commissions plus approved bonuses feed the staff member's own available balance.
- Monthly withdrawal windows, verified encrypted bank details, Admin approval/rejection and manual transfer-reference recording remain required. No automatic team or seller bank payout is enabled.

## Marketing and operational boundaries
- Marketing drafts require Master Admin review; approval does not publish a campaign or activate a coupon.
- Marketing attribution counts show existing coupon redemption totals only. Click tracking and uncoded-sales attribution are not represented as available.
- Operations support replies and queue views do not grant payment verification, listing approval, escrow release or bank-detail access.
