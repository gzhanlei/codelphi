import { getInvitationByToken } from "@/lib/invitation-tokens";
import { getProductInvitationByToken } from "@/lib/product-members";

export interface InvitationView {
  kind: "organization" | "product";
  targetName: string;
  role: string;
  email: string;
}

/** Read-only invitation lookup shared by confirmation rendering and POST validation. */
export async function resolveInvitation(token: string): Promise<InvitationView | null> {
  const organization = await getInvitationByToken(token);
  if (organization) {
    return { kind: "organization", targetName: organization.organizationName, role: organization.role, email: organization.email };
  }
  const product = await getProductInvitationByToken(token);
  if (product) {
    return { kind: "product", targetName: product.productName, role: product.role, email: product.email };
  }
  return null;
}
