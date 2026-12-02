"use client";

import { useEffect, useState } from "react";
import { keccak256, stringToHex } from "viem";
import { CHAIN_ID, NETWORK_LABEL } from "../escrowConfig";
import { readEngagement } from "../lib/escrow";
import { supabase } from "../lib/supabase";

const DIDLAB_CHAIN_ID = `0x${CHAIN_ID.toString(16)}`;

type ChallengeResponse = {
  message: string;
  expiresAt: string;
};

type ReadSpecResponse = {
  description: string;
  storedHash: string;
  calculatedHash: string;
  onChainHash: string;
  matchesBlockchain: boolean;
};

type EthereumProvider = {
  request: (args: {
    method: string;
    params?: unknown[];
  }) => Promise<unknown>;
  on?: (event: string, callback: (value: unknown) => void) => void;
  removeListener?: (
    event: string,
    callback: (value: unknown) => void
  ) => void;
};

function getProvider(): EthereumProvider {
  const ethereum = (
    window as Window & { ethereum?: EthereumProvider }
  ).ethereum;

  if (!ethereum) {
    throw new Error("MetaMask is not detected.");
  }

  return ethereum;
}

async function getErrorMessage(error: {
  message: string;
  context?: unknown;
}): Promise<string> {
  if (error.context instanceof Response) {
    const body = await error.context.text();
    return `HTTP ${error.context.status}: ${body || error.message}`;
  }

  return error.message;
}

export default function EngagementSpecification({ engagementId }: { engagementId: bigint }) {
  const [specHash, setSpecHash] =
    useState<`0x${string}` | null>(null);
  const [clientWallet, setClientWallet] = useState("");
  const [providerWallet, setProviderWallet] = useState("");
  const [connectedWallet, setConnectedWallet] = useState("");

  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");

  const [description, setDescription] = useState("");
  const [result, setResult] =
    useState<"match" | "mismatch" | null>(null);

  const [saving, setSaving] = useState(false);
  const [saveMessage, setSaveMessage] = useState("");
  const [saveError, setSaveError] = useState("");

  const [retrieving, setRetrieving] = useState(false);
  const [retrieveError, setRetrieveError] = useState("");
  const [storedDescription, setStoredDescription] = useState("");
  const [databaseMatch, setDatabaseMatch] =
    useState<boolean | null>(null);

  const [hasRetrieved, setHasRetrieved] = useState(false);

  const isClient =
    !!connectedWallet &&
    !!clientWallet &&
    connectedWallet.toLowerCase() === clientWallet.toLowerCase();

  const isProvider =
    !!connectedWallet &&
    !!providerWallet &&
    connectedWallet.toLowerCase() === providerWallet.toLowerCase();

  useEffect(() => {
    async function loadEngagement() {
      try {
        const engagement = await readEngagement(
          engagementId
        );

        setSpecHash(engagement.specHash);
        setClientWallet(engagement.client);
        setProviderWallet(engagement.provider);
      } catch (error) {
        console.warn(error);
        setLoadError(`Engagement #${engagementId} could not be read from the chain.`);
      } finally {
        setLoading(false);
      }
    }

    loadEngagement();
  }, [engagementId]);

  useEffect(() => {
    const ethereum = (
      window as Window & { ethereum?: EthereumProvider }
    ).ethereum;

    if (!ethereum) return;

    const updateWallet = (value: unknown) => {
      const accounts = Array.isArray(value) ? value : [];
      setConnectedWallet(
        typeof accounts[0] === "string" ? accounts[0] : ""
      );

      setStoredDescription("");
      setDatabaseMatch(null);
      setHasRetrieved(false);
      setSaveMessage("");
      setRetrieveError("");
    };

    ethereum
      .request({ method: "eth_accounts" })
      .then(updateWallet)
      .catch(() => setConnectedWallet(""));

    ethereum.on?.("accountsChanged", updateWallet);

    return () => {
      ethereum.removeListener?.("accountsChanged", updateWallet);
    };
  }, []);

  function verifyDescription() {
    if (!specHash) return;

    const hash = keccak256(
      stringToHex(description.trim())
    );

    setResult(
      hash.toLowerCase() === specHash.toLowerCase()
        ? "match"
        : "mismatch"
    );
  }

  async function signedRequest<T>(
    operation: "save_spec" | "read_spec",
    requestedDescription?: string
  ): Promise<T> {
    const ethereum = getProvider();

    const accounts = (await ethereum.request({
      method: "eth_requestAccounts",
    })) as string[];

    const wallet = accounts[0];

    if (!wallet) {
      throw new Error("Please connect your MetaMask wallet.");
    }

    const chainId = await ethereum.request({
      method: "eth_chainId",
    });

    if (chainId !== DIDLAB_CHAIN_ID) {
      throw new Error(`Switch MetaMask to ${NETWORK_LABEL}.`);
    }

    setConnectedWallet(wallet);

    const requestDetails = {
      operation,
      wallet,
      engagementId: Number(engagementId),
      ...(operation === "save_spec"
        ? { description: requestedDescription }
        : {}),
    };

    const { data: challenge, error: challengeError } =
      await supabase.functions.invoke<ChallengeResponse>(
        "engagement-data",
        {
          body: {
            action: "challenge",
            ...requestDetails,
          },
        }
      );

    if (challengeError) {
      throw new Error(await getErrorMessage(challengeError));
    }

    if (!challenge?.message) {
      throw new Error("Authentication challenge was not returned.");
    }

    const signature = (await ethereum.request({
      method: "personal_sign",
      params: [challenge.message, wallet],
    })) as string;

    const nonce =
      challenge.message.match(/Nonce: (.+)$/m)?.[1]?.trim();

    if (!nonce || !signature) {
      throw new Error("Invalid authentication challenge or signature.");
    }

    const { data, error } =
      await supabase.functions.invoke<T>(
        "engagement-data",
        {
          body: {
            action: operation,
            ...requestDetails,
            nonce,
            signature,
          },
        }
      );

    if (error) {
      throw new Error(await getErrorMessage(error));
    }

    if (!data) {
      throw new Error("No response was returned by Supabase.");
    }

    return data;
  }

  async function saveSpecification() {
    setSaving(true);
    setSaveMessage("");
    setSaveError("");

    try {
      if (!specHash || !clientWallet) {
        throw new Error("Blockchain engagement data is unavailable.");
      }

      const ethereum = getProvider();

      const accounts = (await ethereum.request({
        method: "eth_requestAccounts",
      })) as string[];

      if (
        !accounts[0] ||
        accounts[0].toLowerCase() !== clientWallet.toLowerCase()
      ) {
        throw new Error(
          `Only the client of Engagement #${engagementId} can save its specification.`
        );
      }

      const hash = keccak256(
        stringToHex(description.trim().trim())
      );

      if (hash.toLowerCase() !== specHash.toLowerCase()) {
        throw new Error(
          "Description does not match the on-chain specification hash."
        );
      }

      await signedRequest<unknown>(
        "save_spec",
        description.trim()
      );

      setSaveMessage(
        "Specification saved successfully to Supabase."
      );
    } catch (error) {
      setSaveError(
        error instanceof Error ? error.message : "Save failed."
      );
    } finally {
      setSaving(false);
    }
  }

  async function retrieveSpecification() {
    setRetrieving(true);
    setRetrieveError("");
    setStoredDescription("");
    setDatabaseMatch(null);
    setHasRetrieved(false);

    try {
      if (!specHash) {
        throw new Error("Blockchain hash has not loaded.");
      }

      const data = await signedRequest<ReadSpecResponse>(
        "read_spec"
      );

      if (
        typeof data.description !== "string" ||
        typeof data.storedHash !== "string" ||
        typeof data.calculatedHash !== "string" ||
        typeof data.onChainHash !== "string" ||
        typeof data.matchesBlockchain !== "boolean"
      ) {
        throw new Error("Invalid specification response from Supabase.");
      }

      const localHash = keccak256(
        stringToHex(data.description.trim())
      );

      const matches =
        localHash.toLowerCase() === specHash.toLowerCase() &&
        data.storedHash.toLowerCase() === localHash.toLowerCase() &&
        data.calculatedHash.toLowerCase() === localHash.toLowerCase() &&
        data.onChainHash.toLowerCase() === specHash.toLowerCase() &&
        data.matchesBlockchain === true;

      setStoredDescription(data.description);
      setDatabaseMatch(matches);
      setHasRetrieved(true);
    } catch (error) {
      setRetrieveError(
        error instanceof Error
          ? error.message
          : "Unable to retrieve specification."
      );
    } finally {
      setRetrieving(false);
    }
  }

  const roleText = isClient
    ? "Client"
    : isProvider
      ? "Provider"
      : connectedWallet
        ? "Not a party"
        : "Not connected";

  return (
    <section className="panel">
      <div className="panel-head">
        <h2 className="panel-title">Stored specification</h2>
        <p className="panel-sub">
          Engagement #{engagementId}: the full description is kept privately in Supabase and checked against the
          hash on chain.
        </p>
      </div>

      <div className="panel-body">
        {loading && <p className="text-[13px] text-muted">Reading the chain…</p>}
        {loadError && (
          <p role="alert" className="msg-error">
            {loadError}
          </p>
        )}

        {specHash && (
          <dl className="kv">
            <div className="sm:col-span-2">
              <dt>On-chain spec hash</dt>
              <dd className="mono">{specHash}</dd>
            </div>
            <div>
              <dt>Your role</dt>
              <dd>{roleText}</dd>
            </div>
          </dl>
        )}

        <div className="mt-5 grid gap-5 md:grid-cols-2">
          <div>
            <h3 className="text-[13px] font-semibold">Check a description</h3>
            <p className="mb-2 text-xs text-muted">Hashed in your browser and compared with the chain.</p>
            <input
              type="text"
              value={description}
              onChange={(event) => {
                setDescription(event.target.value);
                setResult(null);
              }}
              placeholder="Service description"
              className="input"
            />
            <button
              type="button"
              onClick={verifyDescription}
              disabled={!description.trim() || !specHash}
              className="btn btn-secondary mt-2"
            >
              Check
            </button>
            {result && (
              <p role="status" className={`mt-2 ${result === "match" ? "msg-ok" : "msg-error"}`}>
                {result === "match"
                  ? "Matches the hash on chain."
                  : "Does not match the hash on chain."}
              </p>
            )}
          </div>

          <div>
            <h3 className="text-[13px] font-semibold">Read from Supabase</h3>
            <p className="mb-2 text-xs text-muted">
              Only the client or provider can read it; MetaMask asks you to sign to prove it.
            </p>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={retrieveSpecification}
                disabled={retrieving || saving || loading || !specHash || (!isClient && !isProvider)}
                className="btn btn-secondary"
              >
                {retrieving ? "Retrieving…" : "Retrieve"}
              </button>
              {isClient && (
                <button
                  type="button"
                  onClick={saveSpecification}
                  disabled={saving || retrieving || loading || !specHash || !description.trim()}
                  className="btn btn-secondary"
                >
                  {saving ? "Saving…" : "Save specification"}
                </button>
              )}
            </div>

            {saveMessage && (
              <p role="status" className="msg-ok mt-2">
                {saveMessage}
              </p>
            )}
            {saveError && (
              <p role="alert" className="msg-error mt-2">
                {saveError}
              </p>
            )}
            {retrieveError && (
              <p role="alert" className="msg-error mt-2">
                {retrieveError}
              </p>
            )}

            {hasRetrieved && (
              <div className={`callout mt-3 ${databaseMatch ? "callout-ok" : "callout-error"}`}>
                <p>{storedDescription}</p>
                <p className="mt-1 text-xs text-muted">
                  {databaseMatch
                    ? "Verified: the stored text matches the hash on chain."
                    : "Mismatch: the stored text and the on-chain hash differ."}
                </p>
              </div>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}
