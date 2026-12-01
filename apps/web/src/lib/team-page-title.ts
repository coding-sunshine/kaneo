/** Team pages are titled "<Team> / <Page>"; the page name alone until the team loads. */
export function teamPageTitle(teamName: string | undefined, page: string) {
  return teamName ? `${teamName} / ${page}` : page;
}
