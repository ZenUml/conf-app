
const HTTP_API_ENDPOINT = 'https://zenuml.com/zaraz/api';
const ZARAZ_TIMEOUT_MS = 5_000;

async function postData(eventType: string, appKey: string, clientKey: string, clientSite: string) {
  // JSON.stringify, not string interpolation: a value containing `"` used to
  // produce invalid JSON and fail the request (#939).
  const body = JSON.stringify({
    events: [
      {
        client: {
          __zarazTrack: eventType,
          appKey,
          clientKey,
          clientSite,
          value: '200',
        },
      },
    ],
  });
  const response = await fetch(HTTP_API_ENDPOINT, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
    },
    body,
    signal: AbortSignal.timeout(ZARAZ_TIMEOUT_MS),
  });

  const data = await response.text();
  if (!response.ok) {
    throw new Error(`Zaraz HTTP ${response.status}: ${data.slice(0, 200)}`);
  }
  console.log(data);
}

export {
  postData
}
