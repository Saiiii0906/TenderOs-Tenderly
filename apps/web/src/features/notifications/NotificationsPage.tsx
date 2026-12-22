import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiClient } from '../../services/apiClient';
import { useAuth } from '../../app/AuthContext';
import { formatUtcTimestamp } from '../../utilities/formatters';
import {
  HoverCard,
  PageTransition,
  StaggerContainer,
  StaggerItem,
} from '../../components/motion/MotionPrimitives';
import { Button, StatusBadge } from '../../components/ui';
import { EmptyState } from '../../components/feedback';

export function NotificationsPage() {
  const { user, activeMembership } = useAuth();
  const queryClient = useQueryClient();
  const { data: items = [], isLoading } = useQuery({
    queryKey: ['notifications', user?.id, activeMembership?.id],
    queryFn: () => apiClient.listNotifications(),
  });

  const markRead = useMutation({
    mutationFn: (id: string) => apiClient.markNotificationRead(id),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['notifications'] });
    },
  });

  return (
    <PageTransition>
      <div className="stack-md">
        <div>
          <h1 className="page-title">Notification Center</h1>
          <p className="page-subtitle">
            Deadlines, amendments, COI assignments, and award updates for your active account.
          </p>
        </div>

        {!isLoading && items.length === 0 ? (
          <EmptyState
            title="All caught up"
            description="No pending procurement notifications for this user."
          />
        ) : (
          <StaggerContainer className="stack-sm">
            {items.map((n) => (
              <StaggerItem key={n.id}>
                <HoverCard>
                  <div
                    className="card card-padded"
                    style={{
                      display: 'flex',
                      flexWrap: 'wrap',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      gap: 12,
                      borderLeft: n.readAt
                        ? '3px solid var(--color-border)'
                        : '3px solid var(--color-accent)',
                    }}
                  >
                    <div className="stack-sm">
                      <div className="row-wrap">
                        <span style={{ fontWeight: 600 }}>{n.title}</span>
                        <StatusBadge
                          label={n.readAt ? 'Read' : 'Unread'}
                          tone={n.readAt ? 'draft' : 'info'}
                        />
                      </div>
                      <p style={{ fontSize: '0.875rem', color: 'var(--color-text-secondary)' }}>
                        {n.body}
                      </p>
                      <span
                        className="mono"
                        style={{ fontSize: '0.75rem', color: 'var(--color-text-muted)' }}
                      >
                        {formatUtcTimestamp(n.createdAt)}
                      </span>
                    </div>
                    <div className="row-wrap">
                      {n.linkPath ? (
                        <Link to={n.linkPath} className="t-btn t-btn--secondary t-btn--sm">
                          Open Workspace
                        </Link>
                      ) : null}
                      {!n.readAt ? (
                        <Button size="sm" onClick={() => markRead.mutate(n.id)}>
                          Mark Read
                        </Button>
                      ) : null}
                    </div>
                  </div>
                </HoverCard>
              </StaggerItem>
            ))}
          </StaggerContainer>
        )}
      </div>
    </PageTransition>
  );
}
