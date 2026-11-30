import { createHash, randomBytes } from "node:crypto";

/** A team's address token: 128 random bits, unguessable. */
export const createIntakeToken = () => randomBytes(16).toString("hex");

export const hashIntakeToken = (token: string) =>
  createHash("sha256").update(token).digest("hex");

/**
 * The tag of a team's reply address, the Reply-To of the replies it sends.
 * It files only answers to those replies, never new tickets, so a team
 * address is not needed (or stored) to send them.
 */
export const replyTag = (tokenHash: string) =>
  createHash("sha256").update(`reply:${tokenHash}`).digest("hex").slice(0, 32);
