import { createClient } from "npm:@supabase/supabase-js@2";
import {
  createPublicClient,
  getAddress,
  http,
  verifyMessage,
  keccak256,
  stringToHex,
} from "npm:viem@2";

// ========================================
// 1. CONFIGURATION
// ========================================

const supabaseUrl = Deno.env.get("SUPABASE_URL");
const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");

const allowedOrigins = [
  "https://teamms.didlab.org",
  "http://localhost:3000",
];

const ESCROW_ADDRESS =
  "0x3fbeE1dBC1929620cAcdcc3C0DA4F2B60f473C88" as const;

const didlabChain = {
  id: 252501,
  name: "DIDLab",
  nativeCurrency: {
    name: "TRUST",
    symbol: "TRUST",
    decimals: 18,
  },
  rpcUrls: {
    default: {
      http: ["https://eth.didlab.org"],
    },
  },
} as const;

const publicClient = createPublicClient({
  chain: didlabChain,
  transport: http("https://eth.didlab.org"),
});

// ========================================
// 2. ESCROW CONTRACT ABI
// ========================================

const escrowAbi = [
  {
    type: "function",
    name: "getEngagement",
    stateMutability: "view",
    inputs: [
      {
        name: "id",
        type: "uint256",
      },
    ],
    outputs: [
      {
        name: "",
        type: "tuple",
        components: [
          { name: "client", type: "address" },
          { name: "status", type: "uint8" },
          { name: "clientConfirmed", type: "bool" },
          { name: "createdAt", type: "uint48" },
          { name: "provider", type: "address" },
          { name: "acceptBy", type: "uint48" },
          { name: "deliveryPeriod", type: "uint32" },
          { name: "deliverBy", type: "uint48" },
          { name: "reviewBy", type: "uint48" },
          { name: "completedAt", type: "uint48" },
          { name: "reviewPeriod", type: "uint32" },
          { name: "amount", type: "uint256" },
          { name: "specHash", type: "bytes32" },
          { name: "deliverableHash", type: "bytes32" },
        ],
      },
    ],
  },
] as const;

type Operation =
  | "verify"
  | "authorize"
  | "save_spec"
  | "read_spec";

// ========================================
// 3. VALIDATION HELPERS
// ========================================

function normalizeWallet(value: unknown): string | null {
  if (
    typeof value !== "string" ||
    !/^0x[a-fA-F0-9]{40}$/.test(value)
  ) {
    return null;
  }

  try {
    return getAddress(value).toLowerCase();
  } catch {
    return null;
  }
}

function parseId(value: unknown): bigint | null {
  if (
    typeof value === "number" &&
    (!Number.isSafeInteger(value) || value <= 0)
  ) {
    return null;
  }

  if (
    typeof value !== "string" &&
    typeof value !== "number"
  ) {
    return null;
  }

  if (!/^[1-9][0-9]*$/.test(String(value))) {
    return null;
  }

  try {
    const id = BigInt(value);

    return id <= (1n << 256n) - 1n
      ? id
      : null;
  } catch {
    return null;
  }
}

// Correct UUID format: 8-4-4-4-12.
function validNonce(value: unknown): value is string {
  return (
    typeof value === "string" &&
    /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/.test(value)
  );
}

function validSignature(
  value: unknown
): value is `0x${string}` {
  return (
    typeof value === "string" &&
    /^0x[0-9a-fA-F]{130}$/.test(value)
  );
}

function parseOperation(
  value: unknown
): Operation | null {
  if (
    value === "verify" ||
    value === "authorize" ||
    value === "save_spec" ||
    value === "read_spec"
  ) {
    return value;
  }

  return null;
}

function hashDescription(description: string) {
  return keccak256(
    stringToHex(description.trim())
  );
}

// ========================================
// 4. BUILD SIGNATURE MESSAGE
// ========================================

function buildMessage(
  wallet: string,
  nonce: string,
  expiresAt: string,
  operation: Operation,
  engagementId?: bigint,
  descriptionHash?: string
) {
  const lines = [
    "ServicePortal wallet authentication",
    "Domain: teamms.didlab.org",
    "Chain ID: 252501",
    `Wallet: ${wallet}`,
  ];

  if (operation !== "verify") {
    if (engagementId === undefined) {
      throw new Error("Missing engagement ID");
    }

    lines.push(`Action: ${operation}`);
    lines.push(`Engagement ID: ${engagementId}`);
  }

  if (operation === "save_spec") {
    if (!descriptionHash) {
      throw new Error("Missing description hash");
    }

    lines.push(
      `Description Hash: ${descriptionHash}`
    );
  }

  lines.push(`Nonce: ${nonce}`);
  lines.push(`Expires: ${expiresAt}`);

  return lines.join("\n");
}

// ========================================
// 5. BLOCKCHAIN AUTHORIZATION
// ========================================

async function getEngagementAccess(
  engagementId: bigint,
  wallet: string
) {
  const engagement =
    await publicClient.readContract({
      address: ESCROW_ADDRESS,
      abi: escrowAbi,
      functionName: "getEngagement",
      args: [engagementId],
    });

  const client =
    engagement.client.toLowerCase();

  const provider =
    engagement.provider.toLowerCase();

  const zeroAddress =
    "0x0000000000000000000000000000000000000000";

  if (
    client === zeroAddress ||
    provider === zeroAddress
  ) {
    return {
      authorized: false,
      role: null,
      engagement,
    };
  }

  const role =
    wallet === client
      ? "client"
      : wallet === provider
        ? "provider"
        : null;

  return {
    authorized: role !== null,
    role,
    engagement,
  };
}

// ========================================
// 6. CORS
// ========================================

function getCorsHeaders(req: Request) {
  const origin =
    req.headers.get("origin") ?? "";

  return {
    "Access-Control-Allow-Origin":
      allowedOrigins.includes(origin)
        ? origin
        : allowedOrigins[0],

    "Vary": "Origin",

    "Access-Control-Allow-Headers":
      "authorization, x-client-info, apikey, content-type",

    "Access-Control-Allow-Methods":
      "POST, OPTIONS",

    "Content-Type": "application/json",
  };
}

// ========================================
// 7. EDGE FUNCTION
// ========================================

Deno.serve(async (req) => {
  const headers = getCorsHeaders(req);

  function respond(
    data: unknown,
    status = 200
  ) {
    return new Response(
      JSON.stringify(data),
      {
        status,
        headers,
      }
    );
  }

  if (req.method === "OPTIONS") {
    return new Response(null, {
      status: 204,
      headers,
    });
  }

  if (req.method !== "POST") {
    return respond(
      { error: "Method not allowed" },
      405
    );
  }

  const origin =
    req.headers.get("origin");

  if (
    origin &&
    !allowedOrigins.includes(origin)
  ) {
    return respond(
      { error: "Origin not allowed" },
      403
    );
  }

  if (!supabaseUrl || !serviceKey) {
    console.error(
      "Missing Supabase configuration"
    );

    return respond(
      { error: "Missing server configuration" },
      500
    );
  }

  const supabase = createClient(
    supabaseUrl,
    serviceKey
  );

  let body: Record<string, unknown>;

  try {
    const parsed = await req.json();

    if (
      !parsed ||
      typeof parsed !== "object" ||
      Array.isArray(parsed)
    ) {
      return respond(
        { error: "Invalid request body" },
        400
      );
    }

    body = parsed;
  } catch {
    return respond(
      { error: "Invalid JSON" },
      400
    );
  }

  try {
    // ====================================
    // ACTION 1: CHALLENGE
    // ====================================

    if (body.action === "challenge") {
      const wallet =
        normalizeWallet(body.wallet);

      if (!wallet) {
        return respond(
          { error: "Invalid wallet" },
          400
        );
      }

      const operation =
        body.operation === undefined
          ? body.engagementId !== undefined
            ? "authorize"
            : "verify"
          : parseOperation(body.operation);

      if (!operation) {
        return respond(
          { error: "Invalid operation" },
          400
        );
      }

      const engagementId =
        operation === "verify"
          ? undefined
          : parseId(body.engagementId);

      if (
        operation !== "verify" &&
        engagementId === null
      ) {
        return respond(
          { error: "Invalid engagement ID" },
          400
        );
      }

      let descriptionHash:
        string | undefined;

      if (operation === "save_spec") {
        if (
          typeof body.description !== "string" ||
          body.description.trim().length === 0 ||
          body.description.length > 10000
        ) {
          return respond(
            { error: "Invalid description" },
            400
          );
        }

        descriptionHash =
          hashDescription(body.description);
      }

      const nonce =
        crypto.randomUUID();

      const expiresAt =
        new Date(
          Date.now() + 5 * 60 * 1000
        ).toISOString();

      const message = buildMessage(
        wallet,
        nonce,
        expiresAt,
        operation,
        engagementId ?? undefined,
        descriptionHash
      );

      const { error } =
        await supabase
          .from("wallet_nonces")
          .insert({
            wallet_address: wallet,
            nonce,
            expires_at: expiresAt,
            challenge_message: message,
          });

      if (error) {
        console.error(
          "Challenge insert:",
          error
        );

        return respond(
          {
            error:
              "Could not create challenge",
          },
          500
        );
      }

      return respond({
        message,
        nonce,
        expiresAt,
        operation,
      });
    }

    // ====================================
    // ACTION 2: VERIFY / AUTHORIZE /
    // SAVE_SPEC / READ_SPEC
    // ====================================

    const operation =
      parseOperation(body.action);

    if (!operation) {
      return respond(
        { error: "Unsupported action" },
        400
      );
    }

    const wallet =
      normalizeWallet(body.wallet);

    if (
      !wallet ||
      !validNonce(body.nonce) ||
      !validSignature(body.signature)
    ) {
      return respond(
        {
          error:
            "Invalid authentication request",
        },
        400
      );
    }

    const engagementId =
      operation === "verify"
        ? undefined
        : parseId(body.engagementId);

    if (
      operation !== "verify" &&
      engagementId === null
    ) {
      return respond(
        { error: "Invalid engagement ID" },
        400
      );
    }

    let description:
      string | undefined;

    let descriptionHash:
      string | undefined;

    if (operation === "save_spec") {
      if (
        typeof body.description !== "string" ||
        body.description.trim().length === 0 ||
        body.description.length > 10000
      ) {
        return respond(
          { error: "Invalid description" },
          400
        );
      }

      description =
        body.description.trim();

      descriptionHash =
        hashDescription(description);
    }

    // ====================================
    // LOOK UP CHALLENGE
    // ====================================

    const {
      data: challenge,
      error: lookupError,
    } = await supabase
      .from("wallet_nonces")
      .select(
        "challenge_message, expires_at, used_at"
      )
      .eq("nonce", body.nonce)
      .eq("wallet_address", wallet)
      .maybeSingle();

    if (lookupError || !challenge) {
      return respond(
        {
          error:
            "Authentication challenge not found",
        },
        401
      );
    }

    if (
      challenge.used_at !== null ||
      !challenge.challenge_message ||
      new Date(
        challenge.expires_at
      ).getTime() <= Date.now()
    ) {
      return respond(
        {
          error:
            "Challenge expired or already used",
        },
        401
      );
    }

    // ====================================
    // TIMESTAMP NORMALIZATION
    // ====================================

    const normalizedExpiresAt =
      new Date(
        challenge.expires_at
      ).toISOString();

    const expectedMessage =
      buildMessage(
        wallet,
        body.nonce,
        normalizedExpiresAt,
        operation,
        engagementId ?? undefined,
        descriptionHash
      );

    if (
      challenge.challenge_message !==
      expectedMessage
    ) {
      return respond(
        {
          error:
            "Challenge does not match request",
        },
        401
      );
    }

    // ====================================
    // VERIFY METAMASK SIGNATURE
    // ====================================

    let signatureValid = false;

    try {
      signatureValid =
        await verifyMessage({
          address: getAddress(wallet),
          message:
            challenge.challenge_message,
          signature: body.signature,
        });
    } catch {
      return respond(
        { error: "Invalid signature" },
        401
      );
    }

    if (!signatureValid) {
      return respond(
        { error: "Invalid signature" },
        401
      );
    }

    // ====================================
    // CONSUME NONCE ATOMICALLY
    // ====================================

    const {
      data: consumed,
      error: consumeError,
    } = await supabase.rpc(
      "consume_wallet_nonce",
      {
        p_nonce: body.nonce,
        p_wallet: wallet,
      }
    );

    if (consumeError) {
      console.error(
        "Nonce consumption:",
        consumeError
      );

      return respond(
        {
          error:
            "Authentication failed",
        },
        500
      );
    }

    if (consumed !== true) {
      return respond(
        {
          error:
            "Challenge already used or expired",
        },
        401
      );
    }

    // ====================================
    // EXISTING WALLET AUTHENTICATION
    // ====================================

    if (operation === "verify") {
      return respond({
        authenticated: true,
        wallet,
        message:
          "Wallet signature verified successfully",
      });
    }

    // ====================================
    // ON-CHAIN AUTHORIZATION
    // ====================================

    let access: Awaited<
      ReturnType<
        typeof getEngagementAccess
      >
    >;

    try {
      access =
        await getEngagementAccess(
          engagementId!,
          wallet
        );
    } catch (error) {
      console.error(
        "Blockchain read:",
        error
      );

      return respond(
        {
          error:
            "Could not verify engagement",
        },
        502
      );
    }

    if (!access.authorized) {
      return respond(
        {
          error:
            "Wallet is not an engagement participant",
        },
        403
      );
    }

    // ====================================
    // ACTION: AUTHORIZE
    // ====================================

    if (operation === "authorize") {
      return respond({
        authenticated: true,
        authorized: true,
        wallet,
        engagementId:
          engagementId!.toString(),
        role: access.role,
      });
    }

    // ====================================
    // ACTION: SAVE_SPEC
    // ====================================

    if (operation === "save_spec") {
      // Only the client can save.
      if (access.role !== "client") {
        return respond(
          {
            error:
              "Only the client can save a specification",
          },
          403
        );
      }

      // Check description against blockchain.
      if (
        descriptionHash!.toLowerCase() !==
        access.engagement.specHash.toLowerCase()
      ) {
        return respond(
          {
            error:
              "Description hash does not match blockchain",
          },
          409
        );
      }

      const id =
        engagementId!.toString();

      // Check for existing specification.
      const {
        data: existing,
        error: existingError,
      } = await supabase
        .from("specs")
        .select("engagement_id")
        .eq("engagement_id", id)
        .maybeSingle();

      if (existingError) {
        console.error(
          "Specification lookup:",
          existingError
        );

        return respond(
          {
            error:
              "Could not check specification",
          },
          500
        );
      }

      if (existing) {
        return respond(
          {
            error:
              "Specification already exists",
          },
          409
        );
      }

      // Save private specification.
      const { error: insertError } =
        await supabase
          .from("specs")
          .insert({
            engagement_id: id,

            client_wallet:
              access.engagement.client.toLowerCase(),

            provider_wallet:
              access.engagement.provider.toLowerCase(),

            document_json: {
              description,
            },

            spec_hash:
              descriptionHash,

            salt: null,
          });

      if (insertError) {
        console.error(
          "Specification insert:",
          insertError
        );

        if (
          insertError.code === "23505"
        ) {
          return respond(
            {
              error:
                "Specification already exists",
            },
            409
          );
        }

        return respond(
          {
            error:
              "Could not save specification",
          },
          500
        );
      }

      return respond({
        success: true,

        engagementId: id,

        specHash:
          descriptionHash,

        message:
          "Specification saved successfully",
      });
    }

    // ====================================
    // ACTION: READ_SPEC
    // UPDATED: SUPPORT JOB-BOARD ENGAGEMENTS
    // ====================================

    if (operation === "read_spec") {
      const id = engagementId!.toString();

      // First look in the specs table.
      const {
        data: spec,
        error: readError,
      } = await supabase
        .from("specs")
        .select(
          "engagement_id, client_wallet, provider_wallet, document_json, spec_hash"
        )
        .eq("engagement_id", id)
        .maybeSingle();

      if (readError) {
        console.error(
          "Specification read:",
          readError
        );

        return respond(
          {
            error:
              "Could not retrieve specification",
          },
          500
        );
      }

      const clientWallet =
        access.engagement.client.toLowerCase();

      const providerWallet =
        access.engagement.provider.toLowerCase();

      const onChainHash =
        access.engagement.specHash.toLowerCase();

      let storedDescription: unknown;
      let storedHash: unknown;

      if (spec) {
        // Validate participants against blockchain.
        if (
          spec.client_wallet?.toLowerCase() !== clientWallet ||
          spec.provider_wallet?.toLowerCase() !== providerWallet
        ) {
          return respond(
            {
              error:
                "Specification participants do not match",
            },
            409
          );
        }

        storedDescription =
          spec.document_json?.description;

        storedHash =
          spec.spec_hash;

      } else {
        // Job-board engagements already store
        // the agreed specification in jb_jobs.
        const {
          data: job,
          error: jobError,
        } = await supabase
          .from("jb_jobs")
          .select(
            "engagement_id, client_wallet, spec_text, spec_hash"
          )
          .eq("engagement_id", id)
          .maybeSingle();

        if (jobError) {
          console.error(
            "Job specification read:",
            jobError
          );

          return respond(
            {
              error:
                "Could not retrieve job specification",
            },
            500
          );
        }

        if (!job) {
          return respond(
            {
              error:
                "Specification not found",
            },
            404
          );
        }

        // Validate the job client against blockchain.
        if (
          job.client_wallet?.toLowerCase() !==
          clientWallet
        ) {
          return respond(
            {
              error:
                "Job client does not match blockchain",
            },
            409
          );
        }

        storedDescription =
          job.spec_text;

        storedHash =
          job.spec_hash;
      }

      // Validate stored data.
      if (
        typeof storedDescription !== "string" ||
        typeof storedHash !== "string"
      ) {
        return respond(
          {
            error:
              "Invalid stored specification",
          },
          500
        );
      }

      // Recalculate the hash of the stored description.
      const calculatedHash =
        hashDescription(storedDescription);

      const matchesBlockchain =
        calculatedHash.toLowerCase() === onChainHash &&
        storedHash.toLowerCase() === onChainHash;

      // Reject modified or inconsistent specifications.
      if (!matchesBlockchain) {
        return respond(
          {
            error:
              "Stored specification does not match blockchain",
          },
          409
        );
      }

      return respond({
        success: true,
        engagementId: id,
        description: storedDescription,
        clientWallet,
        providerWallet,
        storedHash,
        calculatedHash,
        onChainHash: access.engagement.specHash,
        matchesBlockchain,
      });
    }

    return respond(
      { error: "Unsupported action" },
      400
    );

  } catch (error) {
    console.error(
      "Edge Function error:",
      error
    );

    return respond(
      { error: "Request failed" },
      500
    );
  }
});