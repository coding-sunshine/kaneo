// OWNER is not MEMBER in GitHub's enum. COLLABORATOR is an invited writer.
// A stranger is NONE, CONTRIBUTOR, FIRST_TIMER, FIRST_TIME_CONTRIBUTOR or MANNEQUIN.
const TRUSTED_ASSOCIATION = new Set(["OWNER", "MEMBER", "COLLABORATOR"]);

export function isTrustedAssociation(association: string | undefined) {
  return TRUSTED_ASSOCIATION.has(association ?? "");
}
