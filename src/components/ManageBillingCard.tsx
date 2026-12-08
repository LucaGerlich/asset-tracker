import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Button } from "@/components/ui/button";

/**
 * The billing tab of a deployment whose billing lives in the control plane.
 * A plain form post: the handoff route answers with a page that carries a
 * short-lived signed token on to the billing portal.
 */
export function ManageBillingCard() {
  return (
    <Card>
      <CardHeader>
        <CardTitle>Billing</CardTitle>
        <CardDescription>
          Manage your subscription, payment method and invoices in the billing
          portal. You are signed in there automatically.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <form method="post" action="/api/billing/handoff">
          <Button type="submit">Manage billing</Button>
        </form>
      </CardContent>
    </Card>
  );
}
