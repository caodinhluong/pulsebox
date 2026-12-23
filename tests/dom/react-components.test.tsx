// @vitest-environment happy-dom
import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AuthPage } from '../../apps/web/src/components/AuthPage.js';
import { PublicRoadmap } from '../../apps/web/src/components/PublicRoadmap.js';
import { SemanticSearch } from '../../apps/web/src/components/SemanticSearch.js';
import { ClusterDrawer } from '../../apps/web/src/components/ClusterDrawer.js';
import { api, tokenStore } from '../../apps/web/src/lib/api.js';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  localStorage.clear();
});

describe('Layer 2 — React 19 Dashboard & Public Roadmap Component Tests', () => {
  it('AuthPage triggers 1-click Owner Demo login and persists JWT tokens', async () => {
    const loginSpy = vi.spyOn(api, 'login').mockResolvedValue({
      user: { id: 'u1', email: 'admin@pulsebox.dev', name: 'Alex Owner' },
      accessToken: 'acc_tok_123',
      refreshToken: 'ref_tok_456',
    });
    const onAuth = vi.fn();

    render(<AuthPage onAuthenticated={onAuth} />);
    expect(screen.getByText('Owner Demo')).toBeInTheDocument();
    expect(screen.getByText('Viewer Demo')).toBeInTheDocument();

    fireEvent.click(screen.getByText('Owner Demo'));

    await waitFor(() => expect(onAuth).toHaveBeenCalledTimes(1));
    expect(loginSpy).toHaveBeenCalledWith({
      email: 'admin@pulsebox.dev',
      password: 'pulsebox123',
    });
    expect(tokenStore.getAccess()).toBe('acc_tok_123');
    expect(tokenStore.getRefresh()).toBe('ref_tok_456');
  });

  it('PublicRoadmap renders roadmap groups and toggles upvotes interactively', async () => {
    vi.spyOn(api, 'getPublicRoadmap').mockResolvedValue({
      project: { id: 'p1', name: 'ShopFlow Web', slug: 'shopflow-web' },
      items: [
        {
          id: 'c1',
          title: 'Dark mode theme support',
          summary: 'Add dark palette for late night usage',
          category: 'feature',
          status: 'planned',
          feedbackCount: 4,
          upvoteCount: 12,
          tags: ['dark-mode'],
          updatedAt: new Date().toISOString(),
        },
      ],
      changelog: [
        { id: 'r1', version: 'v2.4.0', notes: 'Stripe checkout upgrade', releasedAt: new Date().toISOString() },
      ],
    });
    const voteSpy = vi.spyOn(api, 'togglePublicVote').mockResolvedValue({
      clusterId: 'c1',
      voted: true,
      upvoteCount: 13,
    });

    render(<PublicRoadmap slug="shopflow-web" />);
    await waitFor(() => expect(screen.getByText('Dark mode theme support')).toBeInTheDocument());
    expect(screen.getByText('v2.4.0')).toBeInTheDocument();
    expect(screen.getByTestId('upvote-count-c1')).toHaveTextContent('12');

    fireEvent.click(screen.getByRole('button', { name: /Upvote Dark mode theme support/i }));

    await waitFor(() => expect(screen.getByTestId('upvote-count-c1')).toHaveTextContent('13'));
    expect(voteSpy).toHaveBeenCalledTimes(1);
  });

  it('SemanticSearch displays Hybrid RRF scores (RRF, FTS #, Vec #) and PII badge', async () => {
    vi.spyOn(api, 'searchFeedbacks').mockResolvedValue({
      mode: 'hybrid_rrf',
      rrfK: 60,
      feedbacks: [
        {
          id: 'fb-1',
          clusterId: 'c1',
          clusterTitle: 'Stripe Checkout 500 Crash',
          rawText: 'Checkout crashed with [REDACTED_CARD] error 500',
          rating: 1,
          endUserPlan: 'enterprise',
          piiRedacted: true,
          category: 'bug',
          urgency: 'critical',
          sentimentScore: -0.9,
          summary: 'Checkout error',
          tags: ['checkout'],
          appVersion: 'v2.4.0',
          status: 'processed',
          createdAt: new Date().toISOString(),
          similarity: 0.91,
          ftsRank: 1,
          vectorRank: 2,
          rrfScore: 0.0325,
        },
      ],
    });
    const onSelect = vi.fn();

    render(<SemanticSearch projectId="proj-1" onSelectCluster={onSelect} />);
    await waitFor(() => expect(screen.getByText(/RRF 0\.0325/)).toBeInTheDocument());
    expect(screen.getByText('FTS #1')).toBeInTheDocument();
    expect(screen.getByText('Vec #2')).toBeInTheDocument();
    expect(screen.getByText('91% cos')).toBeInTheDocument();
    expect(screen.getByText('PII Redacted')).toBeInTheDocument();

    fireEvent.click(screen.getByText(/Cluster: Stripe Checkout 500 Crash/));
    expect(onSelect).toHaveBeenCalledWith('c1');
  });

  it('ClusterDrawer posts internal comments for members and enforces read-only mode for viewers', async () => {
    vi.spyOn(api, 'getCluster').mockResolvedValue({
      cluster: {
        id: 'c1',
        projectId: 'p1',
        title: 'Checkout Failure',
        summary: 'Stripe 500 error',
        category: 'bug',
        status: 'open',
        feedbackCount: 2,
        uniqueUsersCount: 2,
        enterpriseCount: 1,
        avgSentiment: -0.8,
        impactScore: 88,
        tags: ['checkout'],
        publicVisible: false,
        upvoteCount: 0,
        firstSeenAt: new Date().toISOString(),
        lastSeenAt: new Date().toISOString(),
      },
      feedbacks: [
        {
          id: 'fb-1',
          clusterId: 'c1',
          rawText: 'Payment crashed on checkout',
          rating: 1,
          endUserPlan: 'enterprise',
          piiRedacted: true,
          category: 'bug',
          urgency: 'critical',
          sentimentScore: -0.8,
          summary: 'Payment crashed',
          tags: [],
          breadcrumbs: [
            { type: 'fetch', message: 'POST /pay -> 500', status: 500, durationMs: 320, timestamp: new Date().toISOString() },
          ],
          appVersion: 'v2.4.0',
          status: 'processed',
          createdAt: new Date().toISOString(),
        },
      ],
      comments: [
        { id: 'cm-1', userId: 'u1', authorName: 'Alex Owner', body: 'Investigating Stripe webhook', createdAt: new Date().toISOString() },
      ],
    });
    const addCommentSpy = vi.spyOn(api, 'addClusterComment').mockResolvedValue({
      comment: { id: 'cm-2', userId: 'u2', authorName: 'Dev Member', body: 'Fix PR #42 open', createdAt: new Date().toISOString() },
    });

    const { rerender } = render(
      <ClusterDrawer
        clusterId="c1"
        allClusters={[]}
        members={[]}
        myRole="member"
        onClose={vi.fn()}
        onUpdated={vi.fn()}
      />,
    );

    await waitFor(() => expect(screen.getByText('Checkout Failure')).toBeInTheDocument());
    expect(screen.getByText(/POST \/pay -> 500/)).toBeInTheDocument();
    expect(screen.getByText('Investigating Stripe webhook')).toBeInTheDocument();

    const input = screen.getByPlaceholderText(/Add root cause note/i);
    fireEvent.change(input, { target: { value: 'Fix PR #42 open' } });
    fireEvent.click(screen.getByRole('button', { name: /Post/i }));

    await waitFor(() => expect(screen.getByText('Fix PR #42 open')).toBeInTheDocument());
    expect(addCommentSpy).toHaveBeenCalledWith('c1', 'Fix PR #42 open');

    // Rerender as viewer -> read-only notice & disabled status selector
    rerender(
      <ClusterDrawer
        clusterId="c1"
        allClusters={[]}
        members={[]}
        myRole="viewer"
        onClose={vi.fn()}
        onUpdated={vi.fn()}
      />,
    );
    expect(screen.getByText(/Viewer role is read-only/i)).toBeInTheDocument();
    expect(screen.getByLabelText('Cluster status')).toBeDisabled();
  });
});
