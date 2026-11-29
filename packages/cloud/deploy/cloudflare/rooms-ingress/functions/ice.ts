interface RoomsIngressBindings {
  TURN_ISSUER: Fetcher
}

export const onRequest: PagesFunction<RoomsIngressBindings> = ({ request, env }) =>
  env.TURN_ISSUER.fetch(request)
