/** A picture of the real control, not a working one, so it has no buttons. */
export function ApprovalDemo() {
  return (
    <figure className="border-line bg-surface rounded-2xl border p-6 sm:p-7">
      <p className="text-muted text-sm font-medium">The agent asks for your approval</p>
      <p className="mt-3 text-xl font-bold">Create an order for Tolu</p>
      <dl className="divide-line mt-4 divide-y text-sm">
        {[
          ['Items', '1 × adire two-piece, size 14'],
          ['Total', '₦28,500'],
          ['Deliver to', 'Yaba'],
          ['The customer said', '“Yes”'],
        ].map(([label, value]) => (
          <div key={label} className="flex justify-between gap-4 py-2.5">
            <dt className="text-muted">{label}</dt>
            <dd className="text-right font-medium">{value}</dd>
          </div>
        ))}
      </dl>
      <figcaption className="text-muted border-line mt-3 border-t pt-4 text-sm">
        Example. In your inbox you approve or reject it, and the agent tells the customer.
      </figcaption>
    </figure>
  );
}
