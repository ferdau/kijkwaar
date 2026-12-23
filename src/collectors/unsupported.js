export function unsupportedProviders() {
  return [
    {
      provider: "hbomax",
      status: "unsupported",
      items: [],
      errors: ["HBO Max heeft geen stabiele publieke catalogus zonder login of licentie."],
    },
    {
      provider: "prime",
      status: "unsupported",
      items: [],
      errors: ["Prime Video wordt ondersteund zodra een TMDB-sleutel beschikbaar is."],
    },
    {
      provider: "appletv",
      status: "unsupported",
      items: [],
      errors: ["Apple TV wordt ondersteund zodra een TMDB-sleutel beschikbaar is."],
    },
  ];
}
