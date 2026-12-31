export async function goToPage(page, name) {
  await page.keyboard.press("Control+k");
  await page
    .getByRole("dialog", { name: "Go to", exact: true })
    .getByRole("button", { name, exact: true })
    .click();
}
export async function chooseTable(page, id) {
  const menu = page.getByRole("button", {
    name: "Open navigation",
    exact: true,
  });
  if (await menu.isVisible()) await menu.click();
  await page
    .locator('.tn-row[data-table-id="' + id + '"]')
    .last()
    .click();
}
