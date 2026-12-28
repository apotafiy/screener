import { describe, expect, it, vi, afterEach } from 'vitest';
import {
  SearchFetchError,
  fetchSearchPage,
  parseSearchResponse,
  takeUnseenSearchItems,
  type SearchItem,
} from './search';
import { getVisitorData } from './innertube';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function videoRenderer(videoId: string, title: string, channel: string): Record<string, unknown> {
  return {
    videoRenderer: {
      videoId,
      title: { runs: [{ text: title }] },
      ownerText: { runs: [{ text: channel }] },
      viewCountText: { simpleText: '1,234 views' },
      publishedTimeText: { simpleText: '2 days ago' },
      lengthText: { simpleText: '4:12' },
      channelThumbnailSupportedRenderers: {
        channelThumbnailWithLinkRenderer: {
          thumbnail: { thumbnails: [{ url: `//yt3.ggpht.com/${videoId}=s68` }] },
        },
      },
      thumbnail: { thumbnails: [{ url: `https://i.ytimg.com/vi/${videoId}/hq.jpg` }] },
    },
  };
}

function playlistLockup(
  playlistId: string,
  title: string,
  channel: string,
  videoCount = '44 videos',
): Record<string, unknown> {
  return {
    lockupViewModel: {
      contentType: 'LOCKUP_CONTENT_TYPE_PLAYLIST',
      contentId: playlistId,
      contentImage: {
        collectionThumbnailViewModel: {
          primaryThumbnail: {
            thumbnailViewModel: {
              image: { sources: [{ url: `https://i.ytimg.com/vi/${playlistId}/hq720.jpg` }] },
              overlays: [
                {
                  thumbnailOverlayBadgeViewModel: {
                    thumbnailBadges: [
                      { thumbnailBadgeViewModel: { text: videoCount } },
                    ],
                  },
                },
              ],
            },
          },
        },
      },
      metadata: {
        lockupMetadataViewModel: {
          title: { content: title },
          metadata: {
            contentMetadataViewModel: {
              metadataRows: [
                {
                  metadataParts: [
                    { text: { content: channel } },
                    { text: { content: 'Playlist' } },
                  ],
                },
              ],
            },
          },
        },
      },
    },
  };
}

function channelRenderer(channelId: string, name: string): Record<string, unknown> {
  return {
    channelRenderer: {
      channelId,
      title: { simpleText: name },
      navigationEndpoint: {
        browseEndpoint: { browseId: channelId, canonicalBaseUrl: `/@${name}` },
      },
      thumbnail: { thumbnails: [{ url: `//yt3.ggpht.com/${channelId}=s88` }] },
    },
  };
}

function shortsLockup(videoId: string, title: string): Record<string, unknown> {
  return {
    entityId: `shorts-shelf-item-${videoId}`,
    accessibilityText: `${title}, 1.1 million views, 2 days ago - play Short`,
    onTap: {
      innertubeCommand: {
        reelWatchEndpoint: {
          videoId,
          thumbnail: { thumbnails: [{ url: `https://i.ytimg.com/vi/${videoId}/frame0.jpg` }] },
        },
      },
    },
    overlayMetadata: {
      primaryText: { content: title },
      secondRow: { metadataParts: [{ text: { content: '1.1M views \u00b7 2d ago' } }] },
    },
    thumbnailViewModel: {
      image: { sources: [{ url: `https://i.ytimg.com/vi/${videoId}/oar2.jpg` }] },
    },
  };
}

function shortsShelf(...lockups: Record<string, unknown>[]): Record<string, unknown> {
  return {
    gridShelfViewModel: {
      header: { sectionHeaderViewModel: { headline: { content: 'Shorts' } } },
      contents: lockups.map((lockup) => ({ shortsLockupViewModel: lockup })),
    },
  };
}

function queueAction(
  videoId: string,
  addOverrides: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    clickTrackingParams: 'QUEUE_CLICK',
    addToPlaylistCommand: {
      openMiniplayer: true,
      videoId,
      videoIds: [videoId],
      listType: 'PLAYLIST_EDIT_LIST_TYPE_QUEUE',
      videoCommand: {
        commandMetadata: { webCommandMetadata: { url: `/watch?v=${videoId}` } },
        watchEndpoint: {
          videoId,
          watchEndpointSupportedOnesieConfig: {
            html5PlaybackOnesieConfig: {
              commonConfig: { url: 'https://example.test/initplayback' },
            },
          },
        },
      },
      onCreateListCommand: {
        createPlaylistServiceEndpoint: { params: 'CAQ%3D' },
      },
      ...addOverrides,
    },
  };
}

function queueMenu(
  videoId: string,
  addOverrides: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    menu: {
      menuRenderer: {
        items: [
          {
            menuNavigationItemRenderer: {
              text: { runs: [{ text: 'Save to playlist' }] },
              navigationEndpoint: { signInEndpoint: {} },
            },
          },
          {
            menuServiceItemRenderer: {
              text: { runs: [{ text: 'Add to queue' }] },
              serviceEndpoint: {
                signalServiceEndpoint: {
                  signal: 'CLIENT_SIGNAL',
                  actions: [queueAction(videoId, addOverrides)],
                },
              },
            },
          },
        ],
      },
    },
  };
}

function downloadItem(videoId: string): Record<string, unknown> {
  return {
    menuServiceItemDownloadRenderer: {
      serviceEndpoint: {
        clickTrackingParams: 'DOWNLOAD_CLICK',
        offlineVideoEndpoint: {
          videoId,
          onAddCommand: {
            getDownloadActionCommand: { videoId, params: 'CAIQAA%3D%3D' },
          },
        },
      },
    },
  };
}

function shareMenuItem(videoId: string): Record<string, unknown> {
  return {
    menuServiceItemRenderer: {
      text: { runs: [{ text: 'Share' }] },
      serviceEndpoint: {
        clickTrackingParams: 'SHARE_CLICK',
        commandMetadata: {
          webCommandMetadata: { sendPost: true, apiUrl: '/youtubei/v1/share/get_share_panel' },
        },
        shareEntityServiceEndpoint: {
          serializedShareEntity: encodeURIComponent(btoa(`\x0a\x0b${videoId}`)),
          commands: [{ openPopupAction: {} }],
        },
      },
    },
  };
}

function shortsMenu(videoId: string): Record<string, unknown> {
  return {
    menuOnTap: {
      innertubeCommand: {
        showSheetCommand: {
          panelLoadingStrategy: {
            inlineContent: {
              sheetViewModel: {
                content: {
                  listViewModel: {
                    listItems: [
                      {
                        listItemViewModel: {
                          title: { content: 'Add to queue' },
                          rendererContext: {
                            commandContext: {
                              onTap: {
                                innertubeCommand: {
                                  signalServiceEndpoint: {
                                    signal: 'CLIENT_SIGNAL',
                                    actions: [queueAction(videoId)],
                                  },
                                },
                              },
                            },
                          },
                        },
                      },
                      {
                        listItemViewModel: {
                          title: { content: 'Send feedback' },
                          rendererContext: {
                            commandContext: {
                              onTap: {
                                innertubeCommand: {
                                  userFeedbackEndpoint: { additionalDatas: [] },
                                },
                              },
                            },
                          },
                        },
                      },
                    ],
                  },
                },
              },
            },
          },
        },
      },
    },
  };
}

function continuation(token: string): Record<string, unknown> {
  return {
    continuationItemRenderer: {
      continuationEndpoint: { continuationCommand: { token } },
    },
  };
}

function pageOne(contents: unknown[]): Record<string, unknown> {
  return {
    contents: {
      twoColumnSearchResultsRenderer: {
        primaryContents: { sectionListRenderer: { contents } },
      },
    },
  };
}

/** Video ids for assertions; channels have no video id. */
function videoIds(items: SearchItem[]): string[] {
  return items.flatMap((item) =>
    item.kind === 'video' || item.kind === 'short' ? [item.videoId] : [],
  );
}

describe('parseSearchResponse', () => {
  it('extracts videos, channels, and Shorts in result order', () => {
    const data = pageOne([
      {
        itemSectionRenderer: {
          contents: [
            videoRenderer('aaaaaaaaaaa', 'First video', 'ChanA'),
            channelRenderer('UCbbbbbbbbbbbbbbbbbbbbbb', 'ChanB'),
            shortsShelf(shortsLockup('ccccccccccc', 'First short')),
            videoRenderer('ddddddddddd', 'Second video', 'ChanD'),
          ],
        },
      },
      continuation('PAGE_2'),
    ]);

    const page = parseSearchResponse(data);
    expect(page.continuation).toBe('PAGE_2');
    expect(page.items.map((item) => item.kind)).toEqual([
      'video',
      'channel',
      'short',
      'video',
    ]);
    expect(page.items[0]).toEqual({
      kind: 'video',
      videoId: 'aaaaaaaaaaa',
      title: 'First video',
      channel: 'ChanA',
      thumbnailUrl: 'https://i.ytimg.com/vi/aaaaaaaaaaa/hq.jpg',
      channelThumbnailUrl: 'https://yt3.ggpht.com/aaaaaaaaaaa=s68',
      viewCount: '1,234 views',
      publishedTime: '2 days ago',
      duration: '4:12',
    });
    expect(page.items[1]).toEqual({
      kind: 'channel',
      channelId: 'UCbbbbbbbbbbbbbbbbbbbbbb',
      name: 'ChanB',
      handle: '@ChanB',
      // Protocol-relative channel avatars are normalized so <img> accepts them.
      thumbnailUrl: 'https://yt3.ggpht.com/UCbbbbbbbbbbbbbbbbbbbbbb=s88',
    });
    expect(page.items[2]).toEqual({
      kind: 'short',
      videoId: 'ccccccccccc',
      title: 'First short',
      thumbnailUrl: 'https://i.ytimg.com/vi/ccccccccccc/oar2.jpg',
      viewCount: '1.1M views',
      publishedTime: '2d ago',
    });
  });

  it('ignores courses, shelves, and non-result modules', () => {
    const data = pageOne([
      {
        itemSectionRenderer: {
          contents: [
            videoRenderer('eeeeeeeeeee', 'Kept', 'ChanE'),
            {
              lockupViewModel: {
                contentType: 'LOCKUP_CONTENT_TYPE_COURSE',
                contentId: 'PLffffffffffffffffffffffffffffffff',
              },
            },
            {
              shelfRenderer: {
                title: { simpleText: 'Latest from ChanE' },
                content: {
                  items: [{ videoRenderer: videoRenderer('ggggggggggg', 'Shelf video', 'ChanE') }],
                },
              },
            },
            { radioRenderer: { title: { simpleText: 'Related' } } },
          ],
        },
      },
    ]);

    const page = parseSearchResponse(data);
    expect(page.items).toHaveLength(1);
    expect(videoIds(page.items)).toEqual(['eeeeeeeeeee']);
  });

  it('parses appended continuation items', () => {
    const data = {
      onResponseReceivedCommands: [
        {
          appendContinuationItemsAction: {
            continuationItems: [
              {
                itemSectionRenderer: {
                  contents: [
                    videoRenderer('hhhhhhhhhhh', 'Page two video', 'ChanH'),
                    shortsShelf(shortsLockup('iiiiiiiiiii', 'Page two short')),
                  ],
                },
              },
              continuation('PAGE_3'),
            ],
          },
        },
      ],
    };

    const page = parseSearchResponse(data);
    expect(page.continuation).toBe('PAGE_3');
    expect(videoIds(page.items)).toEqual(['hhhhhhhhhhh', 'iiiiiiiiiii']);
  });

  it('falls back to metadata count when the badge is not a video count', () => {
    const item = playlistLockup('PL' + 'x'.repeat(32), 'Rust playlist', 'ChanA', 'Playlist');
    const lockup = item.lockupViewModel as {
      metadata: {
        lockupMetadataViewModel: {
          metadata: { contentMetadataViewModel: { metadataRows: unknown[] } };
        };
      };
    };
    lockup.metadata.lockupMetadataViewModel.metadata.contentMetadataViewModel.metadataRows.push({
      metadataParts: [{ text: { content: '12 videos' } }],
    });

    const page = parseSearchResponse(
      pageOne([{ itemSectionRenderer: { contents: [item] } }]),
    );
    const playlist = page.items[0];
    expect(playlist?.kind).toBe('playlist');
    if (playlist?.kind !== 'playlist') throw new Error('expected a playlist');
    expect(playlist.videoCount).toBe('12 videos');
  });

  it('parses playlist lockups with channel, count, and thumbnail', () => {
    const data = pageOne([
      {
        itemSectionRenderer: {
          contents: [playlistLockup('PLxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx', 'The Rust Lang Book', "Let's Get Rusty")],
        },
      },
    ]);

    const page = parseSearchResponse(data);
    expect(page.items).toEqual([
      {
        kind: 'playlist',
        playlistId: 'PLxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx',
        title: 'The Rust Lang Book',
        channel: "Let's Get Rusty",
        videoCount: '44 videos',
        thumbnailUrl: 'https://i.ytimg.com/vi/PLxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx/hq720.jpg',
      },
    ]);
  });

  it('parses video descriptions and verified badges', () => {
    const entry = videoRenderer('aaaaaaaaaaa', 'Rust video', 'ChanA');
    Object.assign(entry.videoRenderer as Record<string, unknown>, {
      detailedMetadataSnippets: [
        {
          snippetText: { runs: [{ text: 'Learn ' }, { text: 'Rust today' }] },
          snippetTextAccessibility: { accessibilityText: 'Hover text to ignore' },
        },
      ],
      descriptionSnippet: { simpleText: 'Fallback snippet' },
      ownerBadges: [
        { metadataBadgeRenderer: { style: 'BADGE_STYLE_TYPE_VERIFIED', tooltip: 'Verified' } },
      ],
    });

    const page = parseSearchResponse(
      pageOne([{ itemSectionRenderer: { contents: [entry] } }]),
    );
    const item = page.items[0];
    expect(item?.kind).toBe('video');
    if (item?.kind !== 'video') throw new Error('expected a video');
    expect(item.description).toBe('Learn Rust today');
    expect(item.channelVerified).toBe(true);
  });

  it('falls back to descriptionSnippet for video descriptions', () => {
    const entry = videoRenderer('aaaaaaaaaaa', 'Rust video', 'ChanA');
    Object.assign(entry.videoRenderer as Record<string, unknown>, {
      detailedMetadataSnippets: [{ snippetText: { simpleText: '   ' } }],
      descriptionSnippet: { runs: [{ text: 'Fallback ' }, { text: 'snippet' }] },
    });

    const page = parseSearchResponse(
      pageOne([{ itemSectionRenderer: { contents: [entry] } }]),
    );
    const item = page.items[0];
    expect(item?.kind).toBe('video');
    if (item?.kind !== 'video') throw new Error('expected a video');
    expect(item.description).toBe('Fallback snippet');
  });

  it('parses channel handle, subscribers, description, and verified badge', () => {
    const entry = channelRenderer('UCbbbbbbbbbbbbbbbbbbbbbb', 'Corey Schafer');
    Object.assign(entry.channelRenderer as Record<string, unknown>, {
      subscriberCountText: { simpleText: '@coreyms' },
      videoCountText: { simpleText: '1.57M subscribers' },
      descriptionSnippet: { runs: [{ text: 'Python ' }, { text: 'tutorials' }] },
      ownerBadges: [
        {
          metadataBadgeRenderer: {
            accessibilityData: { label: 'Verified' },
          },
        },
      ],
    });

    const page = parseSearchResponse(
      pageOne([{ itemSectionRenderer: { contents: [entry] } }]),
    );
    const item = page.items[0];
    expect(item?.kind).toBe('channel');
    if (item?.kind !== 'channel') throw new Error('expected a channel');
    expect(item.handle).toBe('@coreyms');
    expect(item.subscriberCount).toBe('1.57M subscribers');
    expect(item.videoCount).toBeUndefined();
    expect(item.description).toBe('Python tutorials');
    expect(item.channelVerified).toBe(true);
  });

  it('parses channel video count from the generic field layout', () => {
    const entry = channelRenderer('UCbbbbbbbbbbbbbbbbbbbbbb', 'ChanC');
    Object.assign(entry.channelRenderer as Record<string, unknown>, {
      subscriberCountText: { simpleText: '500K subscribers' },
      videoCountText: { simpleText: '1,234 videos' },
    });
    const renderer = entry.channelRenderer as {
      navigationEndpoint: { browseEndpoint: { canonicalBaseUrl: string } };
    };
    renderer.navigationEndpoint.browseEndpoint.canonicalBaseUrl = '/@ChanC';

    const page = parseSearchResponse(
      pageOne([{ itemSectionRenderer: { contents: [entry] } }]),
    );
    const item = page.items[0];
    expect(item?.kind).toBe('channel');
    if (item?.kind !== 'channel') throw new Error('expected a channel');
    expect(item.handle).toBe('@ChanC');
    expect(item.subscriberCount).toBe('500K subscribers');
    expect(item.videoCount).toBe('1,234 videos');
  });

  it('splits combined channel stat and handle chunks', () => {
    const entry = channelRenderer('UCbbbbbbbbbbbbbbbbbbbbbb', 'Combined');
    Object.assign(entry.channelRenderer as Record<string, unknown>, {
      subscriberCountText: {
        runs: [
          { text: '@combined' },
          { text: ' \u00b7 ' },
          { text: '1.57M subscribers' },
          { text: ' \u00b7 ' },
          { text: '1,234 videos' },
        ],
      },
      videoCountText: { simpleText: '1,234 videos' },
    });

    const page = parseSearchResponse(
      pageOne([{ itemSectionRenderer: { contents: [entry] } }]),
    );
    const item = page.items[0];
    expect(item?.kind).toBe('channel');
    if (item?.kind !== 'channel') throw new Error('expected a channel');
    expect(item.handle).toBe('@combined');
    expect(item.subscriberCount).toBe('1.57M subscribers');
    expect(item.videoCount).toBe('1,234 videos');
  });

  it('parses playlist description, count, and verified channel icon', () => {
    const entry = playlistLockup(
      'PLxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx',
      'Rust playlist',
      'Rustacean',
      'Playlist',
    );
    const lockup = entry.lockupViewModel as {
      metadata: {
        lockupMetadataViewModel: {
          metadata: {
            contentMetadataViewModel: { metadataRows: unknown[] };
          };
        };
      };
    };
    lockup.metadata.lockupMetadataViewModel.metadata.contentMetadataViewModel.metadataRows = [
      {
        lockupContentMetadataRowExtension: {
          contentType: 'METADATA_ROW_CONTENT_TYPE_BYLINE',
        },
        metadataParts: [
          {
            text: { content: 'Rustacean' },
            icon: { name: 'CHECK_CIRCLE_FILLED', accessibilityLabel: 'Verified' },
          },
          { text: { content: 'Playlist' } },
        ],
      },
      {
        lockupContentMetadataRowExtension: {
          contentType: 'METADATA_ROW_CONTENT_TYPE_DESCRIPTION',
        },
        metadataParts: [{ text: { content: '  Learn Rust from scratch  ' } }],
      },
      { metadataParts: [{ text: { content: '44 videos' } }] },
    ];

    const page = parseSearchResponse(
      pageOne([{ itemSectionRenderer: { contents: [entry] } }]),
    );
    const item = page.items[0];
    expect(item?.kind).toBe('playlist');
    if (item?.kind !== 'playlist') throw new Error('expected a playlist');
    expect(item.channel).toBe('Rustacean');
    expect(item.videoCount).toBe('44 videos');
    expect(item.description).toBe('Learn Rust from scratch');
    expect(item.channelVerified).toBe(true);
  });

  it('ignores playlist description rows for channel and count extraction', () => {
    const entry = playlistLockup(
      'PLzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzz',
      'Playlist with description first',
      'Playlist',
      'Playlist',
    );
    const lockup = entry.lockupViewModel as {
      metadata: {
        lockupMetadataViewModel: {
          metadata: {
            contentMetadataViewModel: { metadataRows: unknown[] };
          };
        };
      };
    };
    lockup.metadata.lockupMetadataViewModel.metadata.contentMetadataViewModel.metadataRows = [
      {
        lockupContentMetadataRowExtension: {
          contentType: 'METADATA_ROW_CONTENT_TYPE_DESCRIPTION',
        },
        metadataParts: [{ text: { content: '44 videos' } }],
      },
      {
        lockupContentMetadataRowExtension: {
          contentType: 'METADATA_ROW_CONTENT_TYPE_BYLINE',
        },
        metadataParts: [{ text: { content: 'Playlist' } }],
      },
    ];

    const page = parseSearchResponse(
      pageOne([{ itemSectionRenderer: { contents: [entry] } }]),
    );
    const item = page.items[0];
    expect(item?.kind).toBe('playlist');
    if (item?.kind !== 'playlist') throw new Error('expected a playlist');
    expect(item.channel).toBe('');
    expect(item.videoCount).toBeUndefined();
    expect(item.description).toBe('44 videos');
  });

  it('omits optional metadata properties when absent', () => {
    const plainChannel = channelRenderer('UCcccccccccccccccccccccc', 'Plain');
    delete (plainChannel.channelRenderer as Record<string, unknown>).navigationEndpoint;

    const page = parseSearchResponse(
      pageOne([
        {
          itemSectionRenderer: {
            contents: [
              videoRenderer('aaaaaaaaaaa', 'Plain video', 'ChanA'),
              plainChannel,
              playlistLockup('PLyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyy', 'Plain playlist', 'ChanP'),
            ],
          },
        },
      ]),
    );

    const [video, channel, playlist] = page.items;
    expect(video?.kind).toBe('video');
    if (video?.kind !== 'video') throw new Error('expected a video');
    expect(video).not.toHaveProperty('description');
    expect(video).not.toHaveProperty('channelVerified');

    expect(channel?.kind).toBe('channel');
    if (channel?.kind !== 'channel') throw new Error('expected a channel');
    expect(channel).not.toHaveProperty('handle');
    expect(channel).not.toHaveProperty('subscriberCount');
    expect(channel).not.toHaveProperty('videoCount');
    expect(channel).not.toHaveProperty('description');
    expect(channel).not.toHaveProperty('channelVerified');

    expect(playlist?.kind).toBe('playlist');
    if (playlist?.kind !== 'playlist') throw new Error('expected a playlist');
    expect(playlist).not.toHaveProperty('description');
    expect(playlist).not.toHaveProperty('channelVerified');
  });

  it('keeps the exact add-to-queue command for the video', () => {
    const entry = videoRenderer('aaaaaaaaaaa', 'First video', 'ChanA');
    Object.assign(entry.videoRenderer as Record<string, unknown>, queueMenu('aaaaaaaaaaa'));

    const page = parseSearchResponse(
      pageOne([{ itemSectionRenderer: { contents: [entry] } }]),
    );
    const item = page.items[0];
    expect(item?.kind).toBe('video');
    if (item?.kind !== 'video') throw new Error('expected a video');

    const add = item.queueCommand?.addToPlaylistCommand;
    expect(add?.videoId).toBe('aaaaaaaaaaa');
    expect(add?.listType).toBe('PLAYLIST_EDIT_LIST_TYPE_QUEUE');
    expect(add?.openMiniplayer).toBe(true);

    const videoCommand = add?.videoCommand as {
      watchEndpoint?: { watchEndpointSupportedOnesieConfig?: unknown };
    };
    expect(videoCommand.watchEndpoint?.watchEndpointSupportedOnesieConfig).toBeDefined();
  });

  it('ignores a queue command that names a different video', () => {
    const entry = videoRenderer('aaaaaaaaaaa', 'First video', 'ChanA');
    Object.assign(entry.videoRenderer as Record<string, unknown>, queueMenu('bbbbbbbbbbb'));

    const page = parseSearchResponse(
      pageOne([{ itemSectionRenderer: { contents: [entry] } }]),
    );
    const item = page.items[0];
    expect(item?.kind).toBe('video');
    if (item?.kind !== 'video') throw new Error('expected a video');
    expect(item.queueCommand).toBeUndefined();
  });

  it('ignores add-to-playlist actions that are not the queue variant', () => {
    const entry = videoRenderer('aaaaaaaaaaa', 'First video', 'ChanA');
    Object.assign(
      entry.videoRenderer as Record<string, unknown>,
      queueMenu('aaaaaaaaaaa', { listType: 'PLAYLIST_EDIT_LIST_TYPE_WATCH_LATER' }),
    );

    const page = parseSearchResponse(
      pageOne([{ itemSectionRenderer: { contents: [entry] } }]),
    );
    const item = page.items[0];
    expect(item?.kind).toBe('video');
    if (item?.kind !== 'video') throw new Error('expected a video');
    expect(item.queueCommand).toBeUndefined();
  });

  it('ignores a queue action whose playback endpoint names another video', () => {
    const entry = videoRenderer('aaaaaaaaaaa', 'First video', 'ChanA');
    Object.assign(
      entry.videoRenderer as Record<string, unknown>,
      queueMenu('aaaaaaaaaaa', {
        videoCommand: { watchEndpoint: { videoId: 'bbbbbbbbbbb' } },
      }),
    );

    const page = parseSearchResponse(
      pageOne([{ itemSectionRenderer: { contents: [entry] } }]),
    );
    const item = page.items[0];
    expect(item?.kind).toBe('video');
    if (item?.kind !== 'video') throw new Error('expected a video');
    expect(item.queueCommand).toBeUndefined();
  });

  it('leaves queueCommand unset when the menu has no queue action', () => {
    const page = parseSearchResponse(
      pageOne([
        {
          itemSectionRenderer: {
            contents: [videoRenderer('aaaaaaaaaaa', 'First video', 'ChanA')],
          },
        },
      ]),
    );
    const item = page.items[0];
    expect(item?.kind).toBe('video');
    if (item?.kind !== 'video') throw new Error('expected a video');
    expect(item.queueCommand).toBeUndefined();
  });

  it('keeps the download action for the video', () => {
    const entry = videoRenderer('aaaaaaaaaaa', 'First video', 'ChanA');
    Object.assign(entry.videoRenderer as Record<string, unknown>, {
      menu: { menuRenderer: { items: [downloadItem('aaaaaaaaaaa')] } },
    });

    const page = parseSearchResponse(
      pageOne([{ itemSectionRenderer: { contents: [entry] } }]),
    );
    const item = page.items[0];
    expect(item?.kind).toBe('video');
    if (item?.kind !== 'video') throw new Error('expected a video');

    const offline = item.downloadEndpoint?.offlineVideoEndpoint as
      | { videoId?: string }
      | undefined;
    expect(offline?.videoId).toBe('aaaaaaaaaaa');
  });

  it('keeps the share endpoint for the video', () => {
    const entry = videoRenderer('aaaaaaaaaaa', 'First video', 'ChanA');
    Object.assign(entry.videoRenderer as Record<string, unknown>, {
      menu: { menuRenderer: { items: [shareMenuItem('aaaaaaaaaaa')] } },
    });

    const page = parseSearchResponse(
      pageOne([{ itemSectionRenderer: { contents: [entry] } }]),
    );
    const item = page.items[0];
    expect(item?.kind).toBe('video');
    if (item?.kind !== 'video') throw new Error('expected a video');
    expect(item.shareEndpoint?.shareEntityServiceEndpoint.serializedShareEntity).toBeTruthy();
  });

  it('ignores a share endpoint for a different video', () => {
    const entry = videoRenderer('aaaaaaaaaaa', 'First video', 'ChanA');
    Object.assign(entry.videoRenderer as Record<string, unknown>, {
      menu: { menuRenderer: { items: [shareMenuItem('bbbbbbbbbbb')] } },
    });

    const page = parseSearchResponse(
      pageOne([{ itemSectionRenderer: { contents: [entry] } }]),
    );
    const item = page.items[0];
    expect(item?.kind).toBe('video');
    if (item?.kind !== 'video') throw new Error('expected a video');
    expect(item.shareEndpoint).toBeUndefined();
  });

  it('ignores a download action for a different video', () => {
    const entry = videoRenderer('aaaaaaaaaaa', 'First video', 'ChanA');
    Object.assign(entry.videoRenderer as Record<string, unknown>, {
      menu: { menuRenderer: { items: [downloadItem('bbbbbbbbbbb')] } },
    });

    const page = parseSearchResponse(
      pageOne([{ itemSectionRenderer: { contents: [entry] } }]),
    );
    const item = page.items[0];
    expect(item?.kind).toBe('video');
    if (item?.kind !== 'video') throw new Error('expected a video');
    expect(item.downloadEndpoint).toBeUndefined();
  });

  it('reads stats and the queue action from a Short', () => {
    const lockup = shortsLockup('ccccccccccc', 'A short');
    Object.assign(lockup, shortsMenu('ccccccccccc'));

    const page = parseSearchResponse(pageOne([shortsShelf(lockup)]));
    const item = page.items[0];
    expect(item?.kind).toBe('short');
    if (item?.kind !== 'short') throw new Error('expected a short');

    expect(item.viewCount).toBe('1.1M views');
    expect(item.publishedTime).toBe('2d ago');
    expect(item.queueCommand?.addToPlaylistCommand.videoId).toBe('ccccccccccc');
    expect(item.feedbackCommand?.userFeedbackEndpoint).toBeDefined();
  });

  it('reads Shorts stats when YouTube splits them into parts', () => {
    const lockup = shortsLockup('ccccccccccc', 'A short');
    (lockup.overlayMetadata as { secondRow: { metadataParts: unknown[] } }).secondRow = {
      metadataParts: [
        { text: { content: '1.1M views' } },
        { text: { content: '2d ago' } },
      ],
    };

    const page = parseSearchResponse(pageOne([shortsShelf(lockup)]));
    const item = page.items[0];
    expect(item?.kind).toBe('short');
    if (item?.kind !== 'short') throw new Error('expected a short');
    expect(item.viewCount).toBe('1.1M views');
    expect(item.publishedTime).toBe('2d ago');
  });

  it('prefers the full video card when a Short and video share an id', () => {
    const page = parseSearchResponse(
      pageOne([
        {
          itemSectionRenderer: {
            contents: [
              shortsShelf(shortsLockup('aaaaaaaaaaa', 'Same item')),
              videoRenderer('aaaaaaaaaaa', 'Same item', 'ChanA'),
            ],
          },
        },
      ]),
    );

    expect(page.items).toHaveLength(1);
    expect(page.items[0]?.kind).toBe('video');
  });

  it('dedupes a video that appears as both a result and a Short', () => {
    const data = pageOne([
      {
        itemSectionRenderer: {
          contents: [
            videoRenderer('jjjjjjjjjjj', 'Repeated', 'ChanJ'),
            shortsShelf(shortsLockup('jjjjjjjjjjj', 'Repeated')),
          ],
        },
      },
    ]);

    const page = parseSearchResponse(data);
    expect(page.items).toHaveLength(1);
    expect(page.items[0]?.kind).toBe('video');
  });

  it('queues a repeated video only once across pages', () => {
    const video: SearchItem = {
      kind: 'video',
      videoId: 'jjjjjjjjjjj',
      title: 'Repeated',
      channel: 'ChanJ',
    };
    const short: SearchItem = {
      kind: 'short',
      videoId: 'jjjjjjjjjjj',
      title: 'Repeated',
    };
    const other: SearchItem = {
      kind: 'video',
      videoId: 'kkkkkkkkkkk',
      title: 'Other',
      channel: 'ChanK',
    };
    const seen = new Set<string>();

    expect(takeUnseenSearchItems([video], seen)).toEqual([video]);
    expect(takeUnseenSearchItems([short, other], seen)).toEqual([other]);
  });

  it('records unknown renderer-shaped modules for drift detection', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const page = parseSearchResponse(
      pageOne([
        {
          itemSectionRenderer: {
            contents: [
              videoRenderer('aaaaaaaaaaa', 'Known', 'ChanA'),
              { brandNewVideoViewModel: { contentId: 'x' } },
              { shelfRenderer: {} },
            ],
          },
        },
      ]),
    );

    expect(videoIds(page.items)).toEqual(['aaaaaaaaaaa']);
    expect(page.unknownRenderers).toEqual(['brandNewVideoViewModel']);
    expect(warn).toHaveBeenCalled();
  });

  it('flags an unrecognizable first page instead of calling it empty', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const page = parseSearchResponse({
      contents: {
        twoColumnSearchResultsRenderer: {
          primaryContents: {
            sectionListRenderer: {
              contents: [{ brandNewSectionRenderer: { items: [] } }],
            },
          },
        },
      },
    });

    expect(page.items).toEqual([]);
    expect(page.unknownRenderers).toEqual(['brandNewSectionRenderer']);
  });

  it('does not report invalid known renderers as unknown drift', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const page = parseSearchResponse(
      pageOne([
        {
          itemSectionRenderer: {
            contents: [videoRenderer('bad-id', 'Invalid', 'ChanA')],
          },
        },
      ]),
    );

    expect(page.items).toEqual([]);
    expect(page.unknownRenderers).toBeUndefined();
  });

  it('returns an empty page for unrecognized shapes', () => {
    expect(parseSearchResponse({})).toEqual({ items: [], continuation: undefined });
    expect(parseSearchResponse(null)).toEqual({ items: [], continuation: undefined });
  });

  it('finds a continuation token inside the item section', () => {
    const data = pageOne([
      {
        itemSectionRenderer: {
          contents: [videoRenderer('lllllllllll', 'Token holder', 'ChanL'), continuation('ITEM_TOKEN')],
        },
      },
    ]);

    expect(parseSearchResponse(data).continuation).toBe('ITEM_TOKEN');
  });

  it('parses reloaded continuation items', () => {
    const data = {
      onResponseReceivedCommands: [
        {
          reloadContinuationItemsCommand: {
            continuationItems: [
              {
                itemSectionRenderer: {
                  contents: [videoRenderer('mmmmmmmmmmm', 'Reloaded', 'ChanM')],
                },
              },
              continuation('RELOAD_TOKEN'),
            ],
          },
        },
      ],
    };

    const page = parseSearchResponse(data);
    expect(videoIds(page.items)).toEqual(['mmmmmmmmmmm']);
    expect(page.continuation).toBe('RELOAD_TOKEN');
  });

  it('skips renderers with an invalid video id', () => {
    const data = pageOne([
      { itemSectionRenderer: { contents: [videoRenderer('bad', 'Invalid', 'ChanN')] } },
    ]);

    expect(parseSearchResponse(data).items).toEqual([]);
  });

  it('records unknown Shorts shelf child shapes for drift detection', () => {
    const page = parseSearchResponse(
      pageOne([
        {
          gridShelfViewModel: {
            contents: [{ brandNewShortsViewModel: { contentId: 'x' } }],
          },
        },
      ]),
    );
    expect(page.unknownRenderers).toEqual(['brandNewShortsViewModel']);
  });

  it('derives a Short title from accessibility text without splitting on commas', () => {
    const lockup = shortsLockup('nnnnnnnnnnn', 'Hello, world');
    delete lockup.overlayMetadata;
    const data = pageOne([shortsShelf(lockup)]);

    const page = parseSearchResponse(data);
    const item = page.items[0];
    expect(item?.kind === 'short' ? item.title : null).toBe('Hello, world');
  });
});

describe('fetchSearchPage', () => {
  function stubFetch(data: unknown): ReturnType<typeof vi.fn> {
    const fetchMock = vi.fn(
      async (_input: RequestInfo | URL, _init?: RequestInit) =>
        new Response(JSON.stringify(data), { status: 200 }),
    );
    vi.stubGlobal('fetch', fetchMock);
    return fetchMock;
  }

  it('POSTs a query to the page-origin search endpoint', async () => {
    const fetchMock = stubFetch(pageOne([]));
    await fetchSearchPage('rust tutorial', { pageOrigin: 'https://www.youtube.com' });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [input, init] = fetchMock.mock.calls[0] as [URL, RequestInit];
    const url = input instanceof URL ? input : new URL(String(input));
    expect(url.origin).toBe('https://www.youtube.com');
    expect(url.pathname).toBe('/youtubei/v1/search');
    expect(url.searchParams.get('prettyPrint')).toBe('false');
    // The page-origin endpoint needs no API key.
    expect(url.searchParams.has('key')).toBe(false);

    expect(init.method).toBe('POST');
    const body = JSON.parse(String(init.body)) as {
      query?: string;
      continuation?: string;
      context: { client: { clientName: string; clientVersion: string } };
    };
    expect(body.query).toBe('rust tutorial');
    expect(body.continuation).toBeUndefined();
    expect(body.context.client.clientName).toBe('WEB');
    expect(body.context.client.clientVersion).toMatch(/^\d+(\.\d+)+$/);
  });

  it('POSTs a continuation token without a query', async () => {
    const fetchMock = stubFetch({
      onResponseReceivedCommands: [
        {
          appendContinuationItemsAction: {
            continuationItems: [
              {
                itemSectionRenderer: {
                  contents: [videoRenderer('kkkkkkkkkkk', 'Next page', 'ChanK')],
                },
              },
            ],
          },
        },
      ],
    });

    const page = await fetchSearchPage('ignored', {
      continuation: 'TOKEN',
      pageOrigin: 'https://www.youtube.com',
    });

    const init = fetchMock.mock.calls[0]?.[1] as RequestInit;
    const body = JSON.parse(String(init.body)) as {
      query?: string;
      continuation?: string;
    };
    expect(body.continuation).toBe('TOKEN');
    expect(body.query).toBeUndefined();
    expect(videoIds(page.items)).toEqual(['kkkkkkkkkkk']);
  });

  it('remembers visitor data from the response for authenticated calls', async () => {
    stubFetch({ ...pageOne([]), responseContext: { visitorData: 'VISITOR' } });

    await fetchSearchPage('x', { pageOrigin: 'https://www.youtube.com' });

    expect(getVisitorData()).toBe('VISITOR');
  });

  it('throws SearchFetchError for a rejected request', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('rate limited', { status: 429 })),
    );

    await expect(
      fetchSearchPage('x', { pageOrigin: 'https://www.youtube.com' }),
    ).rejects.toMatchObject({ name: 'SearchFetchError', status: 429 });
    await expect(
      fetchSearchPage('x', { pageOrigin: 'https://www.youtube.com' }),
    ).rejects.toBeInstanceOf(SearchFetchError);
  });

  it('rejects an empty query when not continuing', async () => {
    await expect(
      fetchSearchPage('   ', { pageOrigin: 'https://www.youtube.com' }),
    ).rejects.toThrow('requires a query');
  });
});
