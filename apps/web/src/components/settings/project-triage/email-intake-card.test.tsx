import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { EmailIntakeCard } from "./email-intake-card";

type Intake = {
  available: boolean;
  repliesAvailable: boolean;
  enabled: boolean;
  address: string | null;
};
const state = vi.hoisted(() => ({
  getEmailIntake: vi.fn(),
  setEmailIntake: vi.fn(),
  rotateEmailIntake: vi.fn(),
}));

vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("@/fetchers/email-intake/get-email-intake", () => ({
  default: state.getEmailIntake,
}));
vi.mock("@/fetchers/email-intake/set-email-intake", () => ({
  default: state.setEmailIntake,
}));
vi.mock("@/fetchers/email-intake/rotate-email-intake", () => ({
  default: state.rotateEmailIntake,
}));

const key = (name: string) => `settings:projectTriage.emailIntake.${name}`;
const address = "help+0123456789abcdef0123456789abcdef@intake.example.test";
const on: Intake = {
  available: true,
  repliesAvailable: true,
  enabled: true,
  address: null,
};

function show(intake: Intake | Error) {
  if (intake instanceof Error) state.getEmailIntake.mockRejectedValue(intake);
  else state.getEmailIntake.mockResolvedValue(intake);
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const card = (projectId: string) => (
    <QueryClientProvider client={queryClient}>
      <EmailIntakeCard projectId={projectId} />
    </QueryClientProvider>
  );
  const { rerender } = render(card("team-1"));
  return { queryClient, showTeam: (id: string) => rerender(card(id)) };
}

describe("EmailIntakeCard", () => {
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it("says intake is off on the instance and offers no switch", async () => {
    show({ ...on, available: false, enabled: false });
    expect((await screen.findByRole("status")).textContent).toBe(key("off"));
    expect(screen.queryByRole("button", { name: key("enable") })).toBeNull();
  });

  it("shows the address once after turning intake on, even after a refetch", async () => {
    const { queryClient, showTeam } = show({ ...on, enabled: false });
    state.setEmailIntake.mockResolvedValue({ ...on, address });
    fireEvent.click(await screen.findByRole("button", { name: key("enable") }));
    expect(await screen.findByText(address)).toBeTruthy();
    expect(screen.getByText(key("shownOnce"))).toBeTruthy();
    expect(state.setEmailIntake).toHaveBeenCalledWith("team-1", true);

    // Later reads have no address; the one just shown stays on screen.
    state.getEmailIntake.mockResolvedValue(on);
    await queryClient.refetchQueries({ queryKey: ["email-intake", "team-1"] });
    expect(screen.getByText(address)).toBeTruthy();

    // Another team in the same card never shows this team's address.
    showTeam("team-2");
    expect(await screen.findByText(key("hidden"))).toBeTruthy();
    expect(screen.queryByText(address)).toBeNull();
  });

  it("explains a hidden address, rotates it, and turns intake off", async () => {
    show({ ...on, repliesAvailable: false });
    expect(await screen.findByText(key("hidden"))).toBeTruthy();
    expect(screen.queryByText(address)).toBeNull();
    expect(screen.getByRole("status").textContent).toBe(key("repliesOff"));

    state.rotateEmailIntake.mockResolvedValue({ ...on, address });
    fireEvent.click(screen.getByRole("button", { name: key("rotate") }));
    expect(await screen.findByText(address)).toBeTruthy();
    expect(state.rotateEmailIntake).toHaveBeenCalledWith("team-1");

    state.setEmailIntake.mockResolvedValue({ ...on, enabled: false });
    fireEvent.click(screen.getByRole("button", { name: key("disable") }));
    await waitFor(() =>
      expect(state.setEmailIntake).toHaveBeenCalledWith("team-1", false),
    );
    await waitFor(() => expect(screen.queryByText(address)).toBeNull());
    expect(screen.getByRole("button", { name: key("enable") })).toBeTruthy();
  });

  it("shows nothing to someone the API refuses", async () => {
    show(new Error("forbidden"));
    await waitFor(() => expect(state.getEmailIntake).toHaveBeenCalled());
    await waitFor(() => expect(screen.queryByText(key("title"))).toBeNull());
  });
});
