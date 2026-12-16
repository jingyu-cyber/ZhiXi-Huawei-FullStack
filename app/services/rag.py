"""
BiliMind 知识树导航系统

RAG 服务模块 - 向量存储与检索增强问答
"""
from __future__ import annotations

from typing import TYPE_CHECKING, Dict, List, Optional
import threading
from loguru import logger
from app.config import settings
from app.models import VideoContent

if TYPE_CHECKING:
    from langchain_core.documents import Document


class RAGService:
    """
    RAG 服务
    
    负责：
    1. 向量存储管理
    2. 文档添加与检索
    3. 问答功能
    """
    
    def __init__(self, collection_name: str = "bilibili_videos"):
        """
        初始化 RAG 服务
        
        Args:
            collection_name: 向量集合名称
        """
        from langchain_openai import OpenAIEmbeddings, ChatOpenAI
        from langchain_chroma import Chroma
        from langchain_text_splitters import RecursiveCharacterTextSplitter
        from langchain_core.prompts import ChatPromptTemplate

        self.collection_name = collection_name
        
        # 初始化 Embeddings — 三级降级策略
        self.embeddings = None

        # 如果配置为 local，直接使用 ChromaDB 默认本地模型，跳过远程调用
        if getattr(settings, 'embedding_model', '') == 'local':
            logger.info("EMBEDDING_MODEL=local，使用 ChromaDB 默认本地 Embedding (all-MiniLM-L6-v2)")
        else:
            # 0) 若配置了华为云 ModelArts MaaS Embedding 模型，优先接入华为云向量推理
            if getattr(settings, "huawei_maas_api_key", "").strip() and getattr(settings, "huawei_maas_embedding_model", "").strip():
                try:
                    self.embeddings = OpenAIEmbeddings(
                        api_key=settings.huawei_maas_api_key.strip(),
                        base_url=settings.huawei_maas_base_url.strip(),
                        model=settings.huawei_maas_embedding_model.strip(),
                        check_embedding_ctx_length=False,
                        request_timeout=8.0,
                        max_retries=0,
                    )
                    self.embeddings.embed_query("test")
                    logger.info("使用华为云 ModelArts MaaS Embeddings 初始化成功")
                except Exception as e:
                    logger.info(f"华为云 ModelArts MaaS Embeddings 不可用: {e}")
                    self.embeddings = None

            # 1) 尝试 DashScope
            if self.embeddings is None:
                try:
                    from langchain_community.embeddings import DashScopeEmbeddings
                    self.embeddings = DashScopeEmbeddings(
                        dashscope_api_key=settings.openai_api_key,
                        model=settings.embedding_model
                    )
                    self.embeddings.embed_query("test")
                    logger.info("使用 DashScopeEmbeddings 初始化成功")
                except Exception as e:
                    logger.info(f"DashScopeEmbeddings 不可用: {e}")
                    self.embeddings = None

            # 2) 尝试 OpenAI 兼容接口
            if self.embeddings is None:
                try:
                    self.embeddings = OpenAIEmbeddings(
                        api_key=settings.openai_api_key,
                        base_url=settings.openai_base_url,
                        model=settings.embedding_model,
                        check_embedding_ctx_length=False,
                        request_timeout=8.0,
                        max_retries=0,
                    )
                    self.embeddings.embed_query("test")
                    logger.info("使用 OpenAIEmbeddings 初始化成功")
                except Exception as e:
                    logger.info(f"OpenAIEmbeddings 不可用: {e}")
                    self.embeddings = None

            # 3) Fallback: ChromaDB 默认本地 ONNX Embedding (all-MiniLM-L6-v2)
            if self.embeddings is None:
                logger.info("使用 ChromaDB 默认本地 Embedding (all-MiniLM-L6-v2)")

        if self.embeddings is None:
            try:
                from chromadb.utils.embedding_functions import DefaultEmbeddingFunction
                from langchain_core.embeddings import Embeddings

                class _ChromaLocalEmbeddings(Embeddings):
                    def __init__(self) -> None:
                        self._fn = DefaultEmbeddingFunction()

                    def embed_documents(self, texts: List[str]) -> List[List[float]]:
                        if not texts:
                            return []
                        return [[float(x) for x in vec] for vec in self._fn(texts)]

                    def embed_query(self, text: str) -> List[float]:
                        res = self._fn([text])
                        return [float(x) for x in res[0]] if res else []

                self.embeddings = _ChromaLocalEmbeddings()
            except Exception as e:
                logger.warning(f"初始化本地 DefaultEmbeddingFunction 失败: {e}")

        # 初始化向量存储
        chroma_kwargs = {
            "collection_name": collection_name,
            "persist_directory": settings.chroma_persist_directory,
        }
        if self.embeddings is not None:
            chroma_kwargs["embedding_function"] = self.embeddings
        self.vectorstore = Chroma(**chroma_kwargs)
        
        # 初始化 LLM — 走统一 Provider（支持 DashScope / 星火切换）
        # 注意：Embedding 层仍走 DashScope（星火暂不支持兼容的 Embedding API）
        from app.services.llm_provider import get_llm_config
        llm_api_key, llm_base_url, llm_model = get_llm_config()
        self.llm = ChatOpenAI(
            api_key=llm_api_key,
            base_url=llm_base_url,
            model=llm_model,
            temperature=0.5,
            timeout=25.0,
        )
        
        # 文本分割器
        self.text_splitter = RecursiveCharacterTextSplitter(
            chunk_size=1000,
            chunk_overlap=200,
            separators=["\n\n", "\n", "。", "！", "？", ".", "!", "?", " "]
        )
        
        # 问答提示模板
        self.qa_prompt = ChatPromptTemplate.from_messages([
            ("system", """你是一个知识库助手，专门基于用户收藏的 B站视频内容来回答问题。

请遵循以下规则：
1. 根据提供的视频内容来回答问题
2. 回答要自然、友好、有条理
3. 可以引用相关的视频标题作为来源
4. 如果多个视频涉及相同话题，请综合它们的内容

视频内容：
{context}
"""),
            ("human", "{question}")
        ])
        
        # 无内容时的通用回复模板
        self.fallback_prompt = ChatPromptTemplate.from_messages([
            ("system", """你是「小析」，知析（ZhiXi）华为云盘古知识导航系统的教学级助手。

当前情况：知识库中暂未命中与用户问题直接匹配的详细片段（{reason}）。

请严格遵守：
1. 先用一句话简洁说明当前个人知识库暂未命中直接原片片段。
2. 绝对不要拒绝回答，立刻基于专业知识给出清晰、结构化的完整解答（核心直觉、原理解析、举例说明、学习建议）。
3. 建议用户后续可将相关视频或笔记导入知析知识库以便形成证据溯源。"""),
            ("human", "{question}")
        ])
        
        # 摘要提示模板
        self.summary_prompt = ChatPromptTemplate.from_messages([
            ("system", """你是一个内容总结专家。请对以下视频字幕内容进行总结。

要求：
1. 提取核心要点（3-5个）
2. 生成一段简洁的总结（100-200字）
3. 保持原意，不要添加额外信息

字幕内容："""),
            ("human", "{content}")
        ])
    
    def add_video_content(self, video: VideoContent, session_id: Optional[str] = None) -> int:
        """
        添加单个视频内容到向量库

        Args:
            video: VideoContent 对象

        Returns:
            添加的文档块数量
        """
        # 构建完整内容（正文不带标题，避免标题相似度主导召回）
        title = video.title or "未知标题"
        effective_session_id = session_id or getattr(video, "session_id", None) or ""
        content_parts: List[str] = []
        
        if video.content and video.content.strip():
            content_parts.append(video.content.strip())
        
        # 如果有分段提纲，添加结构化信息
        if video.outline:
            outline_text = "\n## 内容提纲\n"
            for item in video.outline:
                item_title = item.get('title', '') or ''
                outline_text += f"\n### {item_title}\n"
                for point in item.get("points", []):
                    point_content = point.get('content', '') or ''
                    if point_content:
                        outline_text += f"- {point_content}\n"
            if outline_text.strip() != "## 内容提纲":
                content_parts.append(outline_text)
        
        full_content = "\n\n".join(content_parts).strip()
        
        # 验证内容不为空
        if not full_content or len(full_content.strip()) < 10:
            logger.warning(f"[{video.bvid}] 内容太少，跳过")
            return 0
        
        # 分块
        chunks = self.text_splitter.split_text(full_content)
        
        if not chunks:
            logger.warning(f"[{video.bvid}] 没有生成文档块")
            return 0
        
        # 过滤空内容块
        valid_chunks = [c for c in chunks if c and c.strip() and len(c.strip()) > 5]
        if not valid_chunks:
            logger.warning(f"[{video.bvid}] 没有有效的文档块")
            return 0
        
        # 创建文档
        from langchain_core.documents import Document

        documents = []
        for i, chunk in enumerate(valid_chunks):
            doc = Document(
                page_content=chunk.strip(),  # 确保是干净的字符串
                metadata={
                    "bvid": video.bvid,
                    "title": title,
                    "source": video.source.value,
                    "chunk_index": i,
                    "url": f"https://www.bilibili.com/video/{video.bvid}",
                    "session_id": effective_session_id,
                }
            )
            documents.append(doc)
        
        # 添加到向量库
        try:
            batch_size = 10
            for idx in range(0, len(documents), batch_size):
                self.vectorstore.add_documents(documents[idx:idx + batch_size])
            logger.info(f"[{video.bvid}] 添加了 {len(documents)} 个文档块")
        except Exception as e:
            logger.error(f"[{video.bvid}] 添加到向量库失败: {e}")
            raise
        
        return len(documents)

    def index_compiled_video_texts(
        self,
        bvid: str,
        title: str,
        texts: List[str],
        session_id: Optional[str] = None,
        owner_mid: Optional[int] = None,
        source_type: str = "bilibili",
    ) -> int:
        """将已编译的视频/多平台文本（Segment + Claim + Content）幂等写入 ChromaDB。"""
        merged_blocks = [t.strip() for t in texts if t and t.strip() and len(t.strip()) > 5]
        if not merged_blocks:
            return 0
        eff_sid = session_id or "shared"
        eff_title = (title or bvid).strip()

        full_text = f"标题：{eff_title}\n" + "\n".join(merged_blocks)
        chunks = [c.strip() for c in self.text_splitter.split_text(full_text) if c and len(c.strip()) > 5]
        if not chunks:
            return 0

        # 幂等去旧：清除同 bvid + session_id 的既有块，避免重复堆积
        try:
            collection = getattr(self.vectorstore, "_collection", None)
            if collection is not None:
                existing = collection.get(where={"$and": [{"bvid": bvid}, {"session_id": eff_sid}]})
                old_ids = existing.get("ids") or []
                if old_ids:
                    collection.delete(ids=old_ids)
        except Exception as del_err:
            logger.debug(f"[{bvid}] 清理旧向量块跳过: {del_err}")

        from langchain_core.documents import Document

        docs = [
            Document(
                page_content=chunk,
                metadata={
                    "bvid": bvid,
                    "title": eff_title,
                    "source": source_type or "bilibili",
                    "chunk_index": i,
                    "session_id": eff_sid,
                    "owner_mid": str(owner_mid) if owner_mid is not None else "",
                },
            )
            for i, chunk in enumerate(chunks)
        ]
        batch_size = 10
        for idx in range(0, len(docs), batch_size):
            self.vectorstore.add_documents(docs[idx : idx + batch_size])
        logger.info(f"[{bvid}] 向量库同步完成，写入 {len(docs)} 个文档块 (session={eff_sid})")
        return len(docs)
    
    def add_videos_batch(self, videos: List[VideoContent], progress_callback=None, session_id: Optional[str] = None) -> dict:
        """
        批量添加视频到向量库
        
        Args:
            videos: VideoContent 列表
            progress_callback: 进度回调 callback(current, total, title)
            
        Returns:
            {"success": 成功数, "failed": 失败数, "chunks": 总块数}
        """
        success = 0
        failed = 0
        total_chunks = 0
        
        for i, video in enumerate(videos):
            try:
                chunks = self.add_video_content(video, session_id=session_id)
                total_chunks += chunks
                success += 1
                
                if progress_callback:
                    progress_callback(i + 1, len(videos), video.title)
                    
            except Exception as e:
                logger.error(f"添加视频失败 [{video.bvid}]: {e}")
                failed += 1
        
        return {
            "success": success,
            "failed": failed,
            "chunks": total_chunks
        }
    
    def search(self, query: str, k: int = 5, bvids: Optional[List[str]] = None, rerank: bool = True, session_id: Optional[str] = None) -> List[Document]:
        """
        检索相关内容，可选 LLM re-ranking
        """
        if not query or not query.strip():
            logger.warning("检索查询为空")
            return []

        try:
            # 空集合直接短路返回，避免空库触发耗时的本地 Embedding 模型推理
            try:
                collection = getattr(self.vectorstore, "_collection", None)
                if collection is not None and int(collection.count()) == 0:
                    logger.info(f"向量集合 [{self.collection_name}] 为空，跳过相似度检索: query='{query}'")
                    return []
            except Exception:
                pass

            # 多召回用于 re-ranking
            fetch_k = k * 3 if rerank else k

            # Build filter
            filter_dict = {}
            if bvids and session_id:
                filter_dict = {"$and": [{"bvid": {"$in": bvids}}, {"session_id": session_id}]}
            elif bvids:
                filter_dict = {"bvid": {"$in": bvids}}
            elif session_id:
                filter_dict = {"session_id": session_id}

            if filter_dict:
                docs = self.vectorstore.similarity_search(query, k=fetch_k, filter=filter_dict)
            else:
                docs = self.vectorstore.similarity_search(query, k=fetch_k)

            # 轻量中文/词面相关性重排：弥补本地英文小模型 all-MiniLM-L6-v2 对中文检索排序偏移
            if len(docs) > 1:
                docs = self._lexical_boost_docs(query, docs)

            logger.info(f"检索完成：query='{query}'，召回={len(docs)}")
            for idx, doc in enumerate(docs):
                meta = doc.metadata or {}
                title = meta.get("title", "")
                bvid = meta.get("bvid", "")
                chunk_index = meta.get("chunk_index", "")
                preview = doc.page_content[:120].replace("\n", " ").strip()
                logger.info(f"召回[{idx+1}] {bvid} #{chunk_index} {title} | {preview}")

            # LLM Re-ranking
            if rerank and len(docs) > k:
                docs = self._rerank_docs(query, docs, k)

            return docs
        except Exception as e:
            logger.warning(f"向量检索失败: {e}")
            return []

    @staticmethod
    def _lexical_boost_docs(query: str, docs: List[Document]) -> List[Document]:
        """按词面/中文字词命中度做稳定重排，避免本地英文向量模型把无关文档排到最前。"""
        import re

        q_clean = re.sub(r"(什么是|是什么|怎么|如何|为什么|请问|一下|介绍|解释|吗|呢|\?|？)", "", (query or "").strip())
        q_clean = q_clean.strip().lower()
        if not q_clean:
            return docs

        tokens: set[str] = {q_clean}
        for seg in re.findall(r"[a-z0-9]{2,}|[\u4e00-\u9fff]{2,}", q_clean):
            tokens.add(seg)
            if re.fullmatch(r"[\u4e00-\u9fff]{3,}", seg):
                for i in range(len(seg) - 1):
                    tokens.add(seg[i : i + 2])

        def _score(doc: Document) -> int:
            meta = doc.metadata or {}
            title = str(meta.get("title") or "").lower()
            body = (doc.page_content or "").lower()
            s = 0
            if q_clean in title:
                s += 30
            if q_clean in body:
                s += 20
            for tok in tokens:
                if len(tok) < 2:
                    continue
                if tok in title:
                    s += 6
                if tok in body:
                    s += 4
            return s

        indexed = [(idx, _score(doc), doc) for idx, doc in enumerate(docs)]
        if not any(sc > 0 for _, sc, _ in indexed):
            return docs
        indexed.sort(key=lambda item: (-item[1], item[0]))
        return [doc for _, _, doc in indexed]

    def _rerank_docs(self, query: str, docs: List[Document], top_k: int) -> List[Document]:
        """使用 LLM 对召回文档进行相关性重排序"""
        try:
            from openai import OpenAI
            from app.services.llm_provider import get_extra_body, get_llm_config, get_model_name
            llm_api_key, llm_base_url, _model = get_llm_config()
            extra = get_extra_body()
            req_kw = {"extra_body": extra} if extra else {}
            client = OpenAI(
                api_key=llm_api_key,
                base_url=llm_base_url,
                timeout=15.0,
            )

            # 构建评分请求
            doc_descriptions = []
            for i, doc in enumerate(docs[:top_k * 2]):  # 最多评估 top_k*2 个
                preview = doc.page_content[:200].replace("\n", " ").strip()
                title = doc.metadata.get("title", "")
                doc_descriptions.append(f"[{i}] 【{title}】{preview}")

            prompt = (
                f"用户问题：{query}\n\n"
                f"以下是候选文档片段，请按与问题的相关性从高到低排序，输出编号列表（如 0,3,1,2）：\n\n"
                + "\n".join(doc_descriptions)
                + "\n\n只输出编号，用逗号分隔。"
            )

            resp = client.chat.completions.create(
                model=get_model_name(),
                messages=[{"role": "user", "content": prompt}],
                temperature=0,
                max_tokens=100,
                **req_kw,
            )
            text = (resp.choices[0].message.content or "").strip()

            # 解析排序结果
            import re
            indices = [int(x) for x in re.findall(r"\d+", text)]
            reranked = []
            seen = set()
            for idx in indices:
                if idx < len(docs) and idx not in seen:
                    reranked.append(docs[idx])
                    seen.add(idx)
                    if len(reranked) >= top_k:
                        break

            # 补充未被排序到的文档
            if len(reranked) < top_k:
                for i, doc in enumerate(docs):
                    if i not in seen:
                        reranked.append(doc)
                        if len(reranked) >= top_k:
                            break

            logger.info(f"Re-ranking 完成：{len(docs)} -> {len(reranked)} 文档")
            return reranked

        except Exception as e:
            logger.warning(f"Re-ranking 失败，返回原始结果: {e}")
            return docs[:top_k]
    
    async def _fallback_answer(self, question: str, reason: str = "") -> dict:
        """
        当没有检索到内容时，让 AI 自然回复
        
        Args:
            question: 用户问题
            reason: 原因说明
            
        Returns:
            回答结果
        """
        try:
            from langchain_core.output_parsers import StrOutputParser
            from langchain_core.runnables import RunnablePassthrough

            chain = (
                {
                    "question": RunnablePassthrough(),
                    "reason": lambda _: (reason or "暂未检索到直接片段"),
                }
                | self.fallback_prompt
                | self.llm
                | StrOutputParser()
            )
            
            answer = await chain.ainvoke(question)
            return {
                "answer": answer,
                "sources": []
            }
        except Exception as e:
            logger.error(f"Fallback 回复失败: {e}")
            return {
                "answer": f"抱歉，{reason}。您可以尝试构建更多收藏夹内容，或者换个问法试试。",
                "sources": []
            }

    async def answer_question(self, question: str, k: int = 5, bvids: Optional[List[str]] = None, session_id: Optional[str] = None) -> dict:
        """
        回答问题
        
        Args:
            question: 用户问题
            k: 检索文档数量
            bvids: 可选，限制在这些视频范围内搜索
            
        Returns:
            {
                "answer": 回答内容,
                "sources": 来源视频列表
            }
        """
        # 先检查向量库是否有内容
        stats = self.get_collection_stats(session_id=session_id)
        if stats["total_chunks"] == 0:
            # 知识库为空时，使用 fallback 让 AI 自然回复
            return await self._fallback_answer(question, "知识库目前还没有内容")
        
        # 检索相关文档
        try:
            docs = self.search(question, k=k, bvids=bvids if bvids else None, session_id=session_id)
        except Exception as e:
            logger.error(f"检索失败: {e}")
            return await self._fallback_answer(question, f"检索时遇到问题")
        
        if not docs:
            # 没检索到内容时，也让 AI 自然回复
            return await self._fallback_answer(question, "没有找到相关内容")
        
        # 构建上下文
        context_parts = []
        seen_bvids = set()
        sources = []
        
        for doc in docs:
            bvid = doc.metadata.get("bvid", "")
            title = doc.metadata.get("title", "未知标题")
            content = doc.page_content.strip()
            
            if content:  # 只添加有内容的文档
                context_parts.append(f"【{title}】\n{content}")
            
            if bvid and bvid not in seen_bvids:
                seen_bvids.add(bvid)
                sources.append({
                    "bvid": bvid,
                    "title": title,
                    "url": doc.metadata.get("url", f"https://www.bilibili.com/video/{bvid}")
                })
        
        # 如果没有有效内容，改为调用通用教学兜底，不直接拒答
        if not context_parts:
            fallback_res = await self._fallback_answer(question, "已定位到相关视频，但暂缺详细字幕正文")
            if sources and not fallback_res.get("sources"):
                fallback_res["sources"] = sources
            return fallback_res

        context = "\n\n---\n\n".join(context_parts)

        # 确保 context 不为空
        if not context.strip():
            fallback_res = await self._fallback_answer(question, "已定位到相关视频，但暂缺详细字幕正文")
            if sources and not fallback_res.get("sources"):
                fallback_res["sources"] = sources
            return fallback_res
        
        # 构建链并执行
        try:
            from langchain_core.output_parsers import StrOutputParser
            from langchain_core.runnables import RunnablePassthrough

            chain = (
                {"context": lambda _: context, "question": RunnablePassthrough()}
                | self.qa_prompt
                | self.llm
                | StrOutputParser()
            )
            
            answer = await chain.ainvoke(question)
            
            return {
                "answer": answer,
                "sources": sources
            }
        except Exception as e:
            logger.error(f"LLM 调用失败: {e}")
            return {
                "answer": f"AI 回答时发生错误: {str(e)}",
                "sources": sources
            }
    
    async def summarize_content(self, content: str) -> str:
        """
        使用 LLM 总结内容（用于字幕内容）
        
        Args:
            content: 原始内容（字幕文本）
            
        Returns:
            总结后的内容
        """
        # 如果内容太长，先截断
        max_length = 10000
        if len(content) > max_length:
            content = content[:max_length] + "\n...(内容已截断)"
        
        from langchain_core.output_parsers import StrOutputParser
        from langchain_core.runnables import RunnablePassthrough

        chain = (
            {"content": RunnablePassthrough()}
            | self.summary_prompt
            | self.llm
            | StrOutputParser()
        )
        
        return await chain.ainvoke(content)
    
    def get_collection_stats(self, session_id: Optional[str] = None) -> dict:
        """获取向量库统计信息"""
        try:
            collection = self.vectorstore._collection
            if session_id:
                result = collection.get(where={"session_id": session_id}, include=["metadatas"])
                metadatas = result.get("metadatas", []) if result else []
                count = len(metadatas)
            else:
                count = collection.count()

            # 获取唯一视频数（兼容不同 ChromaDB 版本）
            bvids = set()
            try:
                if session_id:
                    result = collection.get(where={"session_id": session_id}, include=["metadatas"])
                else:
                    result = collection.get(include=["metadatas"])
                for meta in (result or {}).get("metadatas", []):
                    if meta and "bvid" in meta:
                        bvids.add(meta["bvid"])
            except Exception:
                # ChromaDB 版本兼容：如果 get() 失败，只返回 count
                pass

            return {
                "total_chunks": count,
                "total_videos": len(bvids),
                "collection_name": self.collection_name
            }
        except Exception as e:
            logger.error(f"获取统计信息失败: {e}")
            return {
                "total_chunks": 0,
                "total_videos": 0,
                "collection_name": self.collection_name
            }

    def clear_collection(self, session_id: Optional[str] = None):
        """清空向量库"""
        try:
            where = {"session_id": session_id} if session_id else {}
            self.vectorstore._collection.delete(where=where)
            logger.info(f"已清空向量库: {self.collection_name}, session={session_id or 'ALL'}")
        except Exception as e:
            logger.error(f"清空向量库失败: {e}")
            raise
    
    def delete_video(self, bvid: str, session_id: Optional[str] = None):
        """
        删除指定视频的所有文档块
        
        Args:
            bvid: 视频 BV 号
        """
        try:
            if session_id:
                where = {"$and": [{"bvid": bvid}, {"session_id": session_id}]}
            else:
                where = {"bvid": bvid}
            self.vectorstore._collection.delete(where=where)
            logger.info(f"已删除视频: {bvid}, session={session_id or 'ALL'}")
        except Exception as e:
            logger.error(f"删除视频失败 [{bvid}]: {e}")
            raise


_RAG_INSTANCES: Dict[str, RAGService] = {}
_RAG_LOCK = threading.Lock()


def get_shared_rag_service(collection_name: str = "bilibili_videos") -> RAGService:
    """获取线程安全的 RAGService 全局单例，避免重复加载 Embedding 与 Chroma 连接。"""
    key = collection_name or "bilibili_videos"
    inst = _RAG_INSTANCES.get(key)
    if inst is not None:
        return inst
    with _RAG_LOCK:
        inst = _RAG_INSTANCES.get(key)
        if inst is None:
            inst = RAGService(collection_name=key)
            _RAG_INSTANCES[key] = inst
        return inst
