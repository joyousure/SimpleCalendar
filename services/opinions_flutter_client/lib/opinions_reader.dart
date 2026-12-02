import 'dart:convert';
import 'package:flutter/material.dart';
import 'package:flutter_widget_from_html/flutter_widget_from_html.dart';
import 'package:http/http.dart' as http;
import 'package:url_launcher/url_launcher.dart';

class ArticleSummary {
  const ArticleSummary({
    required this.id,
    required this.urlHash,
    required this.sourceUrl,
    required this.title,
    required this.author,
    required this.publishDate,
    required this.summary,
    required this.createdAt,
  });

  final int id;
  final String urlHash;
  final String sourceUrl;
  final String title;
  final String author;
  final String publishDate;
  final String summary;
  final String createdAt;

  factory ArticleSummary.fromJson(Map<String, dynamic> json) {
    return ArticleSummary(
      id: (json['id'] as num).toInt(),
      urlHash: json['url_hash'] as String? ?? '',
      sourceUrl: json['source_url'] as String? ?? '',
      title: json['title'] as String? ?? '未命名文章',
      author: json['author'] as String? ?? '未知作者',
      publishDate: json['publish_date'] as String? ?? '',
      summary: json['summary'] as String? ?? '',
      createdAt: json['created_at'] as String? ?? '',
    );
  }
}

class ArticleDetail extends ArticleSummary {
  const ArticleDetail({
    required super.id,
    required super.urlHash,
    required super.sourceUrl,
    required super.title,
    required super.author,
    required super.publishDate,
    required super.summary,
    required super.createdAt,
    required this.cleanHtml,
  });

  final String cleanHtml;

  factory ArticleDetail.fromJson(Map<String, dynamic> json) {
    final base = ArticleSummary.fromJson(json);
    return ArticleDetail(
      id: base.id,
      urlHash: base.urlHash,
      sourceUrl: base.sourceUrl,
      title: base.title,
      author: base.author,
      publishDate: base.publishDate,
      summary: base.summary,
      createdAt: base.createdAt,
      cleanHtml: json['clean_html'] as String? ?? '',
    );
  }
}

class OpinionsApiClient {
  OpinionsApiClient({required this.baseUrl, http.Client? httpClient})
      : _client = httpClient ?? http.Client();

  final String baseUrl;
  final http.Client _client;

  Future<List<ArticleSummary>> fetchArticles({int skip = 0, int limit = 20}) async {
    final uri = Uri.parse('$baseUrl/api/articles').replace(
      queryParameters: {'skip': '$skip', 'limit': '$limit'},
    );
    final res = await _client.get(uri).timeout(const Duration(seconds: 15));
    if (res.statusCode != 200) {
      throw Exception('加载文章列表失败 (${res.statusCode})');
    }
    final decoded = jsonDecode(utf8.decode(res.bodyBytes)) as List<dynamic>;
    return decoded
        .map((e) => ArticleSummary.fromJson(e as Map<String, dynamic>))
        .toList();
  }

  Future<ArticleDetail> fetchArticleDetail(int id) async {
    final uri = Uri.parse('$baseUrl/api/articles/$id');
    final res = await _client.get(uri).timeout(const Duration(seconds: 15));
    if (res.statusCode != 200) {
      throw Exception('获取文章详情失败 (${res.statusCode})');
    }
    final decoded = jsonDecode(utf8.decode(res.bodyBytes)) as Map<String, dynamic>;
    return ArticleDetail.fromJson(decoded);
  }

  Future<ArticleDetail> extractArticle(String url) async {
    final uri = Uri.parse('$baseUrl/api/articles/extract');
    final res = await _client
        .post(
          uri,
          headers: {'Content-Type': 'application/json'},
          body: jsonEncode({'url': url}),
        )
        .timeout(const Duration(seconds: 20));
    if (res.statusCode != 200 && res.statusCode != 201) {
      throw Exception('提取文章失败 (${res.statusCode}): ${utf8.decode(res.bodyBytes)}');
    }
    final decoded = jsonDecode(utf8.decode(res.bodyBytes)) as Map<String, dynamic>;
    return ArticleDetail.fromJson(decoded);
  }
}

class OpinionsReaderPage extends StatefulWidget {
  const OpinionsReaderPage({
    super.key,
    required this.apiClient,
    required this.articleId,
  });

  final OpinionsApiClient apiClient;
  final int articleId;

  @override
  State<OpinionsReaderPage> createState() => _OpinionsReaderPageState();
}

class _OpinionsReaderPageState extends State<OpinionsReaderPage> {
  late Future<ArticleDetail> _detailFuture;

  @override
  void initState() {
    super.initState();
    _detailFuture = widget.apiClient.fetchArticleDetail(widget.articleId);
  }

  Future<void> _openSourceUrl(String rawUrl) async {
    final uri = Uri.tryParse(rawUrl);
    if (uri == null || (uri.scheme != 'https' && uri.scheme != 'http')) {
      return;
    }
    await launchUrl(uri, mode: LaunchMode.externalApplication);
  }

  @override
  Widget build(BuildContext context) {
    final colorScheme = Theme.of(context).colorScheme;
    final textTheme = Theme.of(context).textTheme;

    return Scaffold(
      appBar: AppBar(
        title: const Text('观点荟萃 · 原文阅读'),
      ),
      body: FutureBuilder<ArticleDetail>(
        future: _detailFuture,
        builder: (context, snapshot) {
          if (snapshot.connectionState == ConnectionState.waiting) {
            return const Center(child: CircularProgressIndicator());
          }
          if (snapshot.hasError || !snapshot.hasData) {
            return Center(
              child: Padding(
                padding: const EdgeInsets.all(24),
                child: Text(
                  '无法加载文章内容：${snapshot.error}',
                  style: textTheme.bodyMedium?.copyWith(color: colorScheme.error),
                ),
              ),
            );
          }

          final article = snapshot.data!;
          return SingleChildScrollView(
            padding: const EdgeInsets.symmetric(horizontal: 20, vertical: 24),
            child: Center(
              child: ConstrainedBox(
                constraints: const BoxConstraints(maxWidth: 720),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      article.title,
                      style: textTheme.headlineMedium?.copyWith(
                        fontWeight: FontWeight.w700,
                        height: 1.35,
                      ),
                    ),
                    const SizedBox(height: 12),
                    Text(
                      '${article.author} · ${article.publishDate}',
                      style: textTheme.labelMedium?.copyWith(
                        color: colorScheme.onSurfaceVariant,
                      ),
                    ),
                    const SizedBox(height: 20),
                    Divider(color: colorScheme.outline.withValues(alpha: 0.25)),
                    const SizedBox(height: 20),
                    HtmlWidget(
                      article.cleanHtml,
                      textStyle: textTheme.bodyLarge?.copyWith(height: 1.85),
                      onTapUrl: (url) async {
                        await _openSourceUrl(url);
                        return true;
                      },
                    ),
                    if (article.summary.isNotEmpty) ...[
                      const SizedBox(height: 28),
                      Container(
                        width: double.infinity,
                        padding: const EdgeInsets.all(16),
                        decoration: BoxDecoration(
                          color: colorScheme.surfaceContainerHighest.withValues(alpha: 0.45),
                          borderRadius: BorderRadius.circular(12),
                          border: Border.all(
                            color: colorScheme.outline.withValues(alpha: 0.2),
                          ),
                        ),
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Text(
                              '全文导读摘要',
                              style: textTheme.titleSmall?.copyWith(fontWeight: FontWeight.w700),
                            ),
                            const SizedBox(height: 8),
                            Text(
                              article.summary,
                              style: textTheme.bodyMedium?.copyWith(
                                color: colorScheme.onSurfaceVariant,
                                height: 1.65,
                              ),
                            ),
                          ],
                        ),
                      ),
                    ],
                    const SizedBox(height: 24),
                    FilledButton.tonalIcon(
                      onPressed: () => _openSourceUrl(article.sourceUrl),
                      icon: const Icon(Icons.open_in_new_rounded, size: 18),
                      label: const Text('查看原文'),
                    ),
                  ],
                ),
              ),
            ),
          );
        },
      ),
    );
  }
}
