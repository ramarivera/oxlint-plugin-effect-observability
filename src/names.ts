/** Splits `userAPIKey`, `user_api_key` and `user-api-key` into the same lower-case words. */
export const words = (name: string): ReadonlyArray<string> =>
  name
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((word) => word !== "");

export const endsWithWords = (name: string, ending: string): boolean =>
  ` ${words(name).join(" ")}`.endsWith(` ${words(ending).join(" ")}`);

/** Whether the words of `part` appear next to each other in `name`. */
export const containsWords = (name: string, part: string): boolean =>
  ` ${words(name).join(" ")} `.includes(` ${words(part).join(" ")} `);

export const sameWords = (left: string, right: string): boolean =>
  words(left).join(" ") === words(right).join(" ");
