import { client } from "@kaneo/libs";
import { HttpError } from "@/lib/http-error";

/** Gives the team a new intake address, returned this once; the old one stops working. */
async function rotateEmailIntake(projectId: string) {
  const response = await client["email-intake"].project[
    ":projectId"
  ].rotate.$post({ param: { projectId } });
  if (!response.ok) throw await HttpError.fromResponse(response);
  return response.json();
}

export default rotateEmailIntake;
