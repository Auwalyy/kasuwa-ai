# Analytics

What each figure means, for the team and for anyone who compares the app with their own books. All figures are calculated from
stored records when the page opens. Nothing is estimated, except the cost of AI.

**Period:** the last 7, 30 or 90 whole days in the time zone of the business, with today so far. The period before is
compared up to the same time of day. Orders paid in a provider's test mode are left out.

**Who can see it:** owners, admins and managers (`reports:read`).

| Figure                           | Definition                                                                                                                                                                               |
| -------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Revenue                          | Total of orders that became fully paid in the period, with delivery and minus all their refunds. Deposits, unpaid orders and payment links do not count. The overview uses the same rule |
| Orders paid                      | The orders behind that revenue. Fully refunded orders are not among them                                                                                                                 |
| Average order                    | Revenue divided by orders paid                                                                                                                                                           |
| Still to be paid                 | What is missing on all open orders, now                                                                                                                                                  |
| Customers wrote                  | Conversations with at least one message from the customer in the period                                                                                                                  |
| Qualified                        | Of those, customers who are a qualified lead or a customer **now**, or who ordered. Earlier states are not stored                                                                        |
| Ordered                          | Of those, with an order made **from the conversation** in the period, and not cancelled                                                                                                  |
| Paid                             | Of those, with an order that is fully paid                                                                                                                                               |
| Revenue of a channel             | What the orders created in the period brought in so far. It differs from revenue above, which goes by the day of payment                                                                 |
| Best sellers                     | Pieces in the orders behind revenue, without returned ones, at their sale price. Discounts on the order, delivery and other refunds are not taken off                                    |
| Time until shipped               | Median from the creation of an order to its first shipment, or to delivery if it was never marked as shipped                                                                             |
| Failed, returned, cancelled      | Orders to which this happened in the period, whenever they were created                                                                                                                  |
| Money received                   | Every payment credited in the period, with deposits, by method                                                                                                                           |
| Online payments that did not fit | Live payments that were too low, too high, repeated or too late, noticed in the period                                                                                                   |
| Follow-ups done                  | Of the follow-ups due in the period and until now, without cancelled ones                                                                                                                |
| AI agents                        | Answers to customers by their result. The cost includes tests and is an estimate from list prices                                                                                        |
| Stock warning                    | Products whose quantity differs from their recorded changes, now                                                                                                                         |

## Limits

- An order that the team enters without opening it from the conversation counts under "Not made from a conversation". The
  conversion of a channel is then too low.
- Deleting a customer deletes their conversations, so earlier figures about conversations can fall. Orders and revenue stay.
- A refund lowers the revenue of the day on which the order was paid, not of the day of the refund.
- The figures are not accounts and not a tax report. There are no costs of goods, so there is no profit.
