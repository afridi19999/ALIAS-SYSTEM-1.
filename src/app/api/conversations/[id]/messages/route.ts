import { NextResponse } from "next/server";
import { Repository } from "@/lib/db/repo";
import { ConversationAgent } from "@/lib/ai/conversation-agent";
import { ThreadService } from "@/lib/communication/thread-service";
import { TypingStateManager } from "@/lib/communication/typing-state-manager";

async function checkIsAiDisabled(campaignId: string): Promise<boolean> {
  try {
    const [AdminClientThread, AdminCommunicationSettings, mongooseMod, { PresenceService }] =
      await Promise.all([
        import("@/models/AdminClientThread").then((m) => m.default),
        import("@/models/AdminCommunicationSettings").then((m) => m.default),
        import("mongoose").then((m) => m.default),
        import("@/lib/communication/presence-service"),
      ]);

    const campaignIdObj = mongooseMod.Types.ObjectId.isValid(campaignId)
      ? new mongooseMod.Types.ObjectId(campaignId)
      : null;

    const [thread, commState, settings] = await Promise.all([
      AdminClientThread.findOne({
        $or: [...(campaignIdObj ? [{ campaignId: campaignIdObj }] : []), { campaignId }],
      }).lean(),
      PresenceService.getState(),
      AdminCommunicationSettings.findOne({}).lean(),
    ]);

    return Boolean(
      commState.effectiveMode === "MESSAGING_OFF" ||
        settings?.autoReplyGlobalEnabled === false ||
        (thread &&
          (thread.adminControlled ||
            thread.perThreadAiEnabled === false ||
            thread.aiAutoReplyAllowed === false))
    );
  } catch (checkErr) {
    console.warn("[API/Messages] AI control check warning:", checkErr);
    return false;
  }
}

async function persistTurnOutputs(params: {
  campaignId: string;
  conversationId: string;
  campaign: any;
  agentResult: any;
}) {
  const { campaignId, conversationId, campaign, agentResult } = params;

  const [aiMessage, updatedArtifact] = await Promise.all([
    Repository.createMessage({
      conversationId,
      campaignId,
      sender: "ai",
      content: agentResult.ai_message,
      extractedFields: agentResult.extracted_updates,
    }),
    Repository.upsertArtifact1(campaignId, agentResult.extracted_updates, undefined, {
      source: "client_stated",
    }),
  ]);

  const extractedBrandName =
    agentResult.extracted_updates?.client?.company_name || updatedArtifact?.client?.company_name;
  const currentCampaignName = campaign.name || "";
  const isDefaultName =
    !currentCampaignName ||
    currentCampaignName === "New Marketing Campaign" ||
    currentCampaignName === "Untitled Campaign";

  const postTasks: Promise<any>[] = [];

  if (
    extractedBrandName &&
    typeof extractedBrandName === "string" &&
    extractedBrandName.trim().length >= 2 &&
    extractedBrandName.toLowerCase() !== "name"
  ) {
    const cleanBrand = extractedBrandName.trim();
    if (isDefaultName || cleanBrand.toLowerCase() !== currentCampaignName.toLowerCase()) {
      postTasks.push(Repository.updateCampaignName(campaignId, cleanBrand));
    }
  }

  let systemMessage = null;
  if (agentResult.status === "ready_for_confirmation") {
    postTasks.push(Repository.updateCampaignStatus(campaignId, "ready_for_confirmation"));
    postTasks.push(Repository.upsertArtifact1(campaignId, {}, "READY_FOR_REVIEW", { source: "client_stated" }));
    systemMessage = await Repository.createMessage({
      conversationId,
      campaignId,
      sender: "system",
      content:
        "✓ All essential campaign facts have been collected and structured in Artifact-1! Please review the details on the right panel and proceed to confirmation when ready.",
    });
  }

  if (postTasks.length > 0) {
    await Promise.all(postTasks);
  }

  // Non-blocking background sync to Admin Communication Thread so client response is never delayed
  ThreadService.syncCampaignIntakeMessages(campaignId).catch((syncErr) => {
    console.warn("[API/Messages] Background sync warning:", syncErr);
  });

  return { aiMessage, updatedArtifact, systemMessage };
}

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id: rawId } = await params;
    const campaignId = rawId ? rawId.replace(/^[./\\]+|[./\\;,:]+$/g, "") : "";
    if (!campaignId || campaignId.toLowerCase() === "new") {
      return NextResponse.json({ error: "Invalid campaign ID" }, { status: 400 });
    }

    let body: any = {};
    try {
      body = await req.json();
    } catch {
      return NextResponse.json({ error: "Invalid JSON request body" }, { status: 400 });
    }

    const userMessage = body.message?.trim();
    if (!userMessage) {
      return NextResponse.json({ error: "Message content cannot be empty" }, { status: 400 });
    }

    const wantsStream =
      Boolean(body.stream) || (req.headers.get("accept") || "").includes("text/event-stream");

    // 1. Parallelize independent MongoDB reads
    const [campaign, conversation, existingMessages, initialArtifact, isAiDisabled] =
      await Promise.all([
        Repository.getCampaignById(campaignId),
        Repository.getConversation(campaignId),
        Repository.getMessages(campaignId),
        Repository.getArtifact1(campaignId),
        checkIsAiDisabled(campaignId),
      ]);

    if (!campaign) {
      return NextResponse.json({ error: "Campaign not found" }, { status: 404 });
    }

    const conversationId =
      conversation?._id?.toString() || campaign.conversationId?.toString() || "conv_default";

    let artifact = initialArtifact;
    if (!artifact) {
      artifact = await Repository.upsertArtifact1(campaignId, {}, "draft");
    }

    const lastMsg = existingMessages[existingMessages.length - 1];
    const isRetryOfFailedMessage =
      lastMsg && lastMsg.sender === "user" && lastMsg.content.trim() === userMessage.trim();

    if (!isRetryOfFailedMessage) {
      await Repository.createMessage({
        conversationId,
        campaignId,
        sender: "user",
        content: userMessage,
      });
    }

    if (isAiDisabled) {
      ThreadService.syncCampaignIntakeMessages(campaignId).catch(() => {});
      return NextResponse.json({
        success: true,
        aiMessage: null,
        systemMessage: null,
        artifact,
        status: "admin_controlled",
        missingFields: [],
        quickReplies: [],
        engine: "paused",
        isAiDisabled: true,
      });
    }

    const priorHistory = isRetryOfFailedMessage
      ? existingMessages.slice(0, -1)
      : existingMessages;

    TypingStateManager.setAiTyping(campaignId, true, 8000, [conversationId]);

    // Streaming SSE path
    if (wantsStream) {
      const encoder = new TextEncoder();
      const stream = new ReadableStream({
        async start(controller) {
          const sendEvent = (event: string, data: any) => {
            controller.enqueue(encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`));
          };

          try {
            const agentResult = await ConversationAgent.processMessageStream(
              userMessage,
              priorHistory.map((h) => ({ sender: h.sender, content: h.content })),
              artifact,
              (partialMessage, delta) => {
                sendEvent("delta", { partialMessage, delta });
              }
            );

            TypingStateManager.setAiTyping(campaignId, false);

            const currentTyping = TypingStateManager.getTypingState(campaignId);
            if (currentTyping.isTyping && currentTyping.source === "admin") {
              TypingStateManager.cancelAiTyping(campaignId);
              sendEvent("done", {
                success: true,
                aiMessage: null,
                systemMessage: null,
                artifact,
                status: "admin_controlled",
                missingFields: [],
                quickReplies: [],
                engine: "paused",
                isAiDisabled: true,
              });
              controller.close();
              return;
            }

            const { aiMessage, updatedArtifact, systemMessage } = await persistTurnOutputs({
              campaignId,
              conversationId,
              campaign,
              agentResult,
            });

            sendEvent("done", {
              success: true,
              aiMessage,
              systemMessage,
              artifact: updatedArtifact,
              status: agentResult.status,
              missingFields: agentResult.missing_fields,
              quickReplies: agentResult.quick_replies || [],
              engine: agentResult.engine || "demo",
            });
          } catch (err: any) {
            TypingStateManager.setAiTyping(campaignId, false);
            sendEvent("error", {
              error: err.message || "Failed to process chat message",
              code: err.code || (err.name === "AiUnavailableError" ? "AI_UNAVAILABLE" : "INTERNAL_ERROR"),
              statusCode: err.statusCode || 500,
            });
          } finally {
            controller.close();
          }
        },
      });

      return new Response(stream, {
        headers: {
          "Content-Type": "text/event-stream; charset=utf-8",
          "Cache-Control": "no-cache, no-transform",
          Connection: "keep-alive",
        },
      });
    }

    // Standard non-streaming JSON path
    let agentResult: any;
    try {
      agentResult = await ConversationAgent.processMessage(
        userMessage,
        priorHistory.map((h) => ({ sender: h.sender, content: h.content })),
        artifact
      );
    } catch (agentErr) {
      TypingStateManager.setAiTyping(campaignId, false);
      throw agentErr;
    }

    const currentTyping = TypingStateManager.getTypingState(campaignId);
    if (currentTyping.isTyping && currentTyping.source === "admin") {
      TypingStateManager.cancelAiTyping(campaignId);
      return NextResponse.json({
        success: true,
        aiMessage: null,
        systemMessage: null,
        artifact,
        status: "admin_controlled",
        missingFields: [],
        quickReplies: [],
        engine: "paused",
        isAiDisabled: true,
      });
    }

    TypingStateManager.setAiTyping(campaignId, false);

    const { aiMessage, updatedArtifact, systemMessage } = await persistTurnOutputs({
      campaignId,
      conversationId,
      campaign,
      agentResult,
    });

    return NextResponse.json({
      success: true,
      aiMessage,
      systemMessage,
      artifact: updatedArtifact,
      status: agentResult.status,
      missingFields: agentResult.missing_fields,
      quickReplies: agentResult.quick_replies || [],
      engine: agentResult.engine || "demo",
    });
  } catch (error: any) {
    console.error("[API/Messages] Error processing message:", error);
    try {
      const { id: rawId } = await params;
      const campaignId = rawId ? rawId.replace(/^[./\\]+|[./\\;,:]+$/g, "") : "";
      if (campaignId) {
        TypingStateManager.setAiTyping(campaignId, false);
        ThreadService.syncCampaignIntakeMessages(campaignId).catch(() => {});
      }
    } catch {}
    if (error.code === "AI_UNAVAILABLE" || error.name === "AiUnavailableError") {
      return NextResponse.json(
        { error: "AI is currently unavailable", code: "AI_UNAVAILABLE", details: error.message },
        { status: 503 }
      );
    }
    const status = error.statusCode || (error.name === "DatabaseConnectionError" ? 503 : 500);
    return NextResponse.json(
      { error: "Failed to process chat message", details: error.message },
      { status }
    );
  }
}
